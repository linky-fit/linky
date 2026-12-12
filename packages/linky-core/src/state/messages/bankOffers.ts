import { decodeNpub, type Pubkey } from "@linky-fit/linkstr";
import * as PP from "@linky-fit/proxy-payment";
import { Atom } from "effect/reactivity";
import {
  bankPaymentOfferMessageRow,
  compareBankPaymentOfferRows,
} from "../../lib/bankPaymentOfferRows";
import {
  buildUnknownContactId,
  readUnknownContactIdPubkey,
} from "../../lib/contactIdentity";
import type { ContactRowLike, LocalNostrMessage } from "../../types/appTypes";
import * as C from "../../utils/constants";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import * as St from "../../utils/storage";
import { contactsAtom } from "../contacts/readModel";
import { keep, keepRead, kvSeededAtom } from "../platform";
import { currentPubkeyAtom } from "../session/session";
import { ownerCommandsAtom } from "../shell/ownerCommands";
export const bankPaymentOfferStateAtom = keep<PP.BankPaymentOfferState>(
  PP.emptyBankPaymentOfferState,
);
export const contactPubkeysAtom = Atom.readable((get) => {
  const byPk = new Map<Pubkey, string>();
  const byId = new Map<string, Pubkey>();
  for (const c of get(contactsAtom)) {
    const id = (c.id ?? "").trim();
    const npub = normalizeNpubIdentifier(c.npub ?? "");
    const pk = npub ? decodeNpub(npub) : null;
    if (!id || !pk) continue;
    if (!byPk.has(pk)) byPk.set(pk, id);
    byId.set(id, pk);
  }
  return {
    contactIdFor: (pk: Pubkey) => byPk.get(pk) ?? buildUnknownContactId(pk),
    pubkeyFor: (cid: string) =>
      byId.get(cid.trim()) ?? readUnknownContactIdPubkey(cid),
  };
});
export const bankPaymentOfferMessagesAtom = keepRead((get) => {
  const myPk = get(currentPubkeyAtom);
  if (!myPk) return [];
  const { contactIdFor } = get(contactPubkeysAtom);
  return get(bankPaymentOfferStateAtom)
    .offers.flatMap((o) => {
      const id = contactIdFor(o.peer);
      return id ? [bankPaymentOfferMessageRow(o, id, myPk)] : [];
    })
    .sort(compareBankPaymentOfferRows);
});
export const bankOfferDefaultsAtom = kvSeededAtom(
  (kv) => ({
    recipientCount: PP.clampBankPaymentOfferRecipientCount(
      St.getInitialBankPaymentOfferRecipientCount(
        PP.BANK_PAYMENT_OFFER_DEFAULT_RECIPIENT_COUNT,
        kv,
      ),
    ),
    staggerDelaySec: PP.clampBankPaymentOfferStaggerDelaySec(
      St.getInitialBankPaymentOfferStaggerDelaySec(
        PP.BANK_PAYMENT_OFFER_DEFAULT_STAGGER_DELAY_SEC,
        kv,
      ),
    ),
  }),
  (kv, d) => {
    kv.setItem(
      C.BANK_PAYMENT_OFFER_RECIPIENT_COUNT_STORAGE_KEY,
      String(d.recipientCount),
    );
    kv.setItem(
      C.BANK_PAYMENT_OFFER_STAGGER_DELAY_SEC_STORAGE_KEY,
      String(d.staggerDelaySec),
    );
  },
  { persistSeed: true },
);
export interface BankPaymentOfferRequest {
  amountSat?: unknown;
  amountText: string;
  contacts: readonly ContactRowLike[];
  currency?: unknown;
  singleTabRiskAccepted?: boolean;
  spdPayload?: unknown;
  staggerDelaySec?: unknown;
}
export interface RequestedBankPaymentOffer {
  chatId: string;
  offerId: string;
}
export const bankOfferCommandsAtom = ownerCommandsAtom<{
  readonly requestBankPaymentOffer: (
    request: BankPaymentOfferRequest,
  ) => Promise<RequestedBankPaymentOffer | null>;
  readonly respondToBankPaymentOffer: (
    message: LocalNostrMessage,
    nextStatus: PP.BankOfferStatus,
    options?: PP.BankPaymentOfferResponseOptions,
  ) => Promise<boolean>;
}>();
