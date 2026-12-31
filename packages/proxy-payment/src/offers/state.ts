import {
  BankOfferId,
  isOffererBankPaymentOfferStatus,
  type BankOfferInboxEvent,
  type BankOfferStatus,
  type Pubkey,
} from "@linky-fit/linkstr";
import { isBankPaymentOfferCurrency } from "../bankQr/bankPayment";
import { bankPaymentTerms } from "./drafts";
import {
  bankPaymentOffersOf,
  findBankPaymentOffer,
  type BankPaymentOffer,
} from "./offer";
import {
  hasBankPaymentOfferTimedPhase,
  isWholeOfferTerminalStatus,
} from "./status";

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

// A local id names one offer across chats, including when two people chose the same wire id.
export const localBankOfferId = (event: BankOfferInboxEvent, me: Pubkey) =>
  event.offerer === me
    ? event.offerId
    : BankOfferId.make(event.offerer + ":" + event.offerId);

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
    case "extended":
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
  status: BankOfferStatus,
  expiresAtSec: number | null,
) => {
  if (!known) return true;
  if (isWholeOfferTerminalStatus(known.status)) return false;
  if (isWholeOfferTerminalStatus(status)) return true;
  switch (status) {
    case "offered":
    case "bank_details_sent":
      if (status === known.status)
        return (expiresAtSec ?? 0) > (known.expiresAtSec ?? 0);
      return (
        status === "bank_details_sent" &&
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
  offerId: BankOfferId,
): BankPaymentOffer | null => {
  const { status, sentAt, currency } = event;
  if (!isBankPaymentOfferCurrency(currency)) return null;
  let spdPayload = known?.spdPayload ?? null;
  if (status === "bank_details_sent") {
    if (known?.bankDetailsSentAtSec && spdPayload !== event.spdPayload)
      return null;
    const terms = event.spdPayload ? bankPaymentTerms(event.spdPayload) : null;
    if (terms?.currency === currency && terms.fiatAmount === event.fiatAmount)
      spdPayload = event.spdPayload;
    else if (event._tag === "OwnBankOfferSnapshotConfirmed") return null;
  }
  const phase = status === "extended" ? null : status;
  const advances = phase !== null && advance(known, phase, event.expiresAtSec);
  const acceptedAtSec =
    known?.acceptedAtSec ?? (status === "accepted" ? sentAt : null);
  const bankDetailsSentAtSec =
    known?.bankDetailsSentAtSec ??
    (status === "bank_details_sent" ? sentAt : null);
  const bankPaidAtSec =
    known?.bankPaidAtSec ?? (status === "bank_paid" ? sentAt : null);
  const current = advances ? phase : known?.status;
  if (!current) return null;
  // The greatest deadline wins, so an extension counts in whatever order it arrives.
  const knownExpiresAtSec = known?.expiresAtSec ?? null;
  const expiresAtSec = hasBankPaymentOfferTimedPhase(current)
    ? Math.max(knownExpiresAtSec ?? 0, event.expiresAtSec ?? 0) || null
    : null;
  if (
    !advances &&
    expiresAtSec === knownExpiresAtSec &&
    known?.acceptedAtSec === acceptedAtSec &&
    known?.bankDetailsSentAtSec === bankDetailsSentAtSec &&
    known?.bankPaidAtSec === bankPaidAtSec
  )
    return null;
  const amountText = event.fiatAmount + " " + currency;
  const info = {
    offerId,
    offererPublicKey: event.offerer,
    amountSat: event.amountSat,
    amountText,
    currency,
    status: current,
    bankPaidAtSec,
    bankPaidId:
      known?.bankPaidId ?? (status === "bank_paid" ? event.snapshotId : null),
    initiatedAtSec: known?.initiatedAtSec ?? sentAt,
    statusUpdatedAtSec: advances
      ? sentAt
      : (known?.statusUpdatedAtSec ?? sentAt),
    expiresAtSec,
    spdPayload,
  };
  return {
    ...info,
    wireOfferId: event.offerId,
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
  const offerId = localBankOfferId(event, me);
  const group = bankPaymentOffersOf(state.offers, offerId);
  if (group.some((offer) => !matchesTerms(offer, event))) return unchanged;
  const known = findBankPaymentOffer(group, peer, offerId);
  if (known?.snapshotId === event.snapshotId) return unchanged;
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
  const offer = merge(known, event, peer, offerId);
  if (!offer) return unchanged;
  const waiting = state.pending.filter(
    (p) =>
      p.offerer === event.offerer &&
      p.offerId === event.offerId &&
      bankPaymentOfferSnapshotPeer(p) === peer,
  );
  let next: BankPaymentOfferState = {
    offers: [...state.offers.filter((o) => o !== known), offer],
    pending: state.pending.filter((p) => !waiting.includes(p)),
  };
  const accepted: AppliedBankPaymentOfferSnapshot[] =
    offer.snapshotId === event.snapshotId ||
    event.status === "bank_paid" ||
    event.status === "extended"
      ? [{ offer, event }]
      : [];
  for (const pending of waiting.sort((a, b) => a.sentAt - b.sentAt)) {
    const replay = applyBankPaymentOfferSnapshot(next, pending, me);
    next = replay.state;
    accepted.push(...replay.accepted);
  }
  return { state: next, accepted };
};
