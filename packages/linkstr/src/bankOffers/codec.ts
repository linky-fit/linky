import { Option, Result, Schema } from "effect";
import {
  isPubkey,
  isRumorId,
  isUnixSeconds,
  type Pubkey,
  type UnixSeconds,
} from "../domain/primitives";
import type { DropReason } from "../inbox/events";
import { rumorWithHash, type Rumor } from "../internal/nostrEvent";
import {
  bankOfferTerms,
  isOffererBankPaymentOfferStatus,
  type BankOfferDraft,
} from "./domain";
import {
  BankOfferSnapshotReceived,
  OwnBankOfferSnapshotConfirmed,
  type BankOfferInboxEvent,
} from "./events";

export const BANK_OFFER_KIND = 24141;
export const BANK_OFFER_VALUE = "bank_payment_offer";

const readTerms = Schema.decodeUnknownOption(Schema.Struct(bankOfferTerms));
const integer = (value: string | undefined) =>
  value && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))
    ? Number(value)
    : null;

export const encodeBankOfferRumor = (
  draft: BankOfferDraft,
  author: Pubkey,
  sentAt: UnixSeconds,
): Rumor => {
  const timed =
    draft.status === "offered" || draft.status === "bank_details_sent";
  return rumorWithHash({
    pubkey: author,
    created_at: sentAt,
    kind: BANK_OFFER_KIND,
    tags: [
      ["p", draft.to],
      ["offer", draft.offerId],
      ["status", draft.status],
      ["sat", String(draft.amountSat)],
      ["fiat", draft.fiatAmount, draft.currency],
      ...(timed && draft.expiresAtSec
        ? [["expires", String(draft.expiresAtSec)]]
        : []),
      ["linky", BANK_OFFER_VALUE],
    ],
    content:
      draft.status === "bank_details_sent" ? (draft.spdPayload ?? "") : "",
  });
};

export const decodeBankOfferRumor = (
  rumor: Rumor,
  me: Pubkey,
): Result.Result<BankOfferInboxEvent, DropReason> => {
  const invalid = Result.fail<DropReason>("invalid-bank-offer");
  if (rumor.kind !== BANK_OFFER_KIND || !isRumorId(rumor.id)) return invalid;
  const tags = new Map<string, string[]>();
  for (const [name, ...values] of rumor.tags) {
    if (
      !name ||
      !["p", "offer", "status", "sat", "fiat", "expires"].includes(name)
    )
      continue;
    if (tags.has(name) || values.length !== (name === "fiat" ? 2 : 1))
      return invalid;
    tags.set(name, values);
  }
  const to = tags.get("p")?.[0];
  const author = rumor.pubkey;
  if (!isPubkey(to) || to === author || (me !== to && me !== author))
    return invalid;
  const terms = readTerms({
    offerId: tags.get("offer")?.[0],
    status: tags.get("status")?.[0],
    amountSat: integer(tags.get("sat")?.[0]),
    fiatAmount: tags.get("fiat")?.[0],
    currency: tags.get("fiat")?.[1],
  });
  if (Option.isNone(terms)) return invalid;
  const { status } = terms.value;
  const details = status === "bank_details_sent";
  const expiresAtSec = integer(tags.get("expires")?.[0]);
  if (details || status === "offered") {
    if (!isUnixSeconds(expiresAtSec) || expiresAtSec <= rumor.created_at)
      return invalid;
  } else if (tags.has("expires")) return invalid;
  if (
    details
      ? !rumor.content || rumor.content !== rumor.content.trim()
      : rumor.content !== ""
  )
    return invalid;
  const snapshot = {
    ...terms.value,
    snapshotId: rumor.id,
    sentAt: rumor.created_at,
    offerer: isOffererBankPaymentOfferStatus(status) ? author : to,
    spdPayload: details ? rumor.content : null,
    expiresAtSec: isUnixSeconds(expiresAtSec) ? expiresAtSec : null,
  };
  return Result.succeed(
    author === me
      ? new OwnBankOfferSnapshotConfirmed({ ...snapshot, to })
      : new BankOfferSnapshotReceived({ ...snapshot, from: author }),
  );
};
