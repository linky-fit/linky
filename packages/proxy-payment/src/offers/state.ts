import {
  isOffererBankPaymentOfferStatus,
  type BankOfferInboxEvent,
  type Pubkey,
} from "@linky-fit/linkstr";
import { isBankPaymentOfferCurrency } from "../bankQr/bankPayment";
import { bankPaymentTerms } from "./drafts";
import {
  bankPaymentOffersOf,
  findBankPaymentOffer,
  type BankPaymentOffer,
} from "./offer";
import { isWholeOfferTerminalStatus } from "./status";

export interface BankPaymentOfferState {
  offers: readonly BankPaymentOffer[];
  pending: readonly BankOfferInboxEvent[];
}

export const emptyBankPaymentOfferState: BankPaymentOfferState = {
  offers: [],
  pending: [],
};

export interface AppliedBankPaymentOfferSnapshot {
  event: BankOfferInboxEvent;
  offer: BankPaymentOffer;
}

export interface BankPaymentOfferSnapshotResult {
  accepted: readonly AppliedBankPaymentOfferSnapshot[];
  state: BankPaymentOfferState;
}

const MAX_PENDING_SNAPSHOTS = 256;
export const bankPaymentOfferSnapshotPeer = (
  event: BankOfferInboxEvent,
): Pubkey =>
  event._tag === "BankOfferSnapshotReceived" ? event.from : event.to;

const matchesTerms = (offer: BankPaymentOffer, event: BankOfferInboxEvent) =>
  offer.offererPublicKey === event.offerer &&
  offer.amountSat === event.amountSat &&
  offer.fiatAmount === event.fiatAmount &&
  offer.currency === event.currency;

const needsHistory = (
  event: BankOfferInboxEvent,
  known: BankPaymentOffer | null,
  ownOffer: boolean,
) => {
  switch (event.status) {
    case "accepted":
    case "declined":
      return !known;
    case "bank_details_sent":
      return !ownOffer && !known?.acceptedAtSec;
    case "bank_paid":
      return !known?.bankDetailsSentAtSec;
    default:
      return false;
  }
};

const advance = (
  known: BankPaymentOffer | null,
  event: BankOfferInboxEvent,
) => {
  if (!known) return true;
  if (isWholeOfferTerminalStatus(known.status)) return false;
  if (isWholeOfferTerminalStatus(event.status)) return true;
  switch (event.status) {
    case "offered":
    case "bank_details_sent":
      if (event.status === known.status)
        return (event.expiresAtSec ?? 0) > (known.expiresAtSec ?? 0);
      return (
        event.status === "bank_details_sent" &&
        (known.status === "accepted" || known.status === "offered")
      );
    case "accepted_by_other":
      return known.status === "offered" || known.status === "accepted";
    case "accepted":
    case "declined":
      return known.status === "offered";
    case "bank_paid":
      return known.status === "bank_details_sent";
    default:
      return false;
  }
};

const merge = (
  known: BankPaymentOffer | null,
  event: BankOfferInboxEvent,
  peer: Pubkey,
): BankPaymentOffer | null => {
  const { status, sentAt, currency } = event;
  if (!isBankPaymentOfferCurrency(currency)) return null;
  if (status === "bank_details_sent") {
    const terms = event.spdPayload ? bankPaymentTerms(event.spdPayload) : null;
    if (
      terms?.currency !== currency ||
      terms.fiatAmount !== event.fiatAmount ||
      (known?.spdPayload && known.spdPayload !== event.spdPayload)
    )
      return null;
  }
  const advances = advance(known, event);
  const acceptedAtSec =
    known?.acceptedAtSec ?? (status === "accepted" ? sentAt : null);
  const bankDetailsSentAtSec =
    known?.bankDetailsSentAtSec ??
    (status === "bank_details_sent" ? sentAt : null);
  const bankPaidAtSec =
    known?.bankPaidAtSec ?? (status === "bank_paid" ? sentAt : null);
  const current = advances ? status : known?.status;
  if (!current) return null;
  const extendsInvitation =
    status === "offered" &&
    current === "accepted" &&
    (event.expiresAtSec ?? 0) > (known?.expiresAtSec ?? 0);
  if (
    !advances &&
    !extendsInvitation &&
    known?.acceptedAtSec === acceptedAtSec &&
    known?.bankDetailsSentAtSec === bankDetailsSentAtSec &&
    known?.bankPaidAtSec === bankPaidAtSec
  )
    return null;
  const amountText = event.fiatAmount + " " + currency;
  const inheritsDeadline =
    !extendsInvitation && (!advances || current === "accepted");
  const info = {
    offerId: event.offerId,
    offererPublicKey: event.offerer,
    amountSat: event.amountSat,
    amountText,
    currency,
    status: current,
    bankPaidAtSec,
    initiatedAtSec: known?.initiatedAtSec ?? sentAt,
    statusUpdatedAtSec: advances
      ? sentAt
      : (known?.statusUpdatedAtSec ?? sentAt),
    expiresAtSec: inheritsDeadline
      ? (known?.expiresAtSec ?? null)
      : event.expiresAtSec,
    spdPayload: known?.spdPayload ?? event.spdPayload,
  };
  return {
    ...info,
    peer,
    fiatAmount: event.fiatAmount,
    acceptedAtSec,
    bankDetailsSentAtSec,
    snapshotId: advances
      ? event.snapshotId
      : (known?.snapshotId ?? event.snapshotId),
    createdAtSec: Math.min(known?.createdAtSec ?? sentAt, sentAt),
    content: JSON.stringify({ type: "linky.bank_payment_offer", ...info }),
  };
};

export const applyBankPaymentOfferSnapshot = (
  state: BankPaymentOfferState,
  event: BankOfferInboxEvent,
  me: Pubkey,
): BankPaymentOfferSnapshotResult => {
  const unchanged = { accepted: [], state };
  const peer = bankPaymentOfferSnapshotPeer(event);
  const author = event._tag === "BankOfferSnapshotReceived" ? peer : me;
  const ownOffer = event.offerer === me;
  if (
    peer === me ||
    (!ownOffer && event.offerer !== peer) ||
    isOffererBankPaymentOfferStatus(event.status) !== (event.offerer === author)
  )
    return unchanged;
  const group = bankPaymentOffersOf(state.offers, event.offerId);
  if (group.some((offer) => !matchesTerms(offer, event))) return unchanged;
  const known = findBankPaymentOffer(group, peer, event.offerId);
  if (known?.snapshotId === event.snapshotId) return unchanged;
  if (
    group.some((offer) => isWholeOfferTerminalStatus(offer.status)) &&
    !known &&
    !isWholeOfferTerminalStatus(event.status) &&
    event.status !== "bank_details_sent"
  )
    return unchanged;
  if (needsHistory(event, known, ownOffer)) {
    if (state.pending.some((p) => p.snapshotId === event.snapshotId))
      return unchanged;
    return {
      accepted: [],
      state: {
        ...state,
        pending: [...state.pending, event].slice(-MAX_PENDING_SNAPSHOTS),
      },
    };
  }
  const offer = merge(known, event, peer);
  if (!offer) return unchanged;
  const waiting = state.pending.filter(
    (p) =>
      p.offerId === event.offerId && bankPaymentOfferSnapshotPeer(p) === peer,
  );
  let next: BankPaymentOfferState = {
    offers: [...state.offers.filter((o) => o !== known), offer],
    pending: state.pending.filter((p) => !waiting.includes(p)),
  };
  const accepted: AppliedBankPaymentOfferSnapshot[] =
    offer.snapshotId === event.snapshotId || event.status === "bank_paid"
      ? [{ offer, event }]
      : [];
  for (const pending of waiting.sort((a, b) => a.sentAt - b.sentAt)) {
    const replay = applyBankPaymentOfferSnapshot(next, pending, me);
    next = replay.state;
    accepted.push(...replay.accepted);
  }
  return { state: next, accepted };
};
