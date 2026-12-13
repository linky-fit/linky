import { decodeNpub, type Pubkey } from "@linky-fit/linkstr";
import * as PP from "@linky-fit/proxy-payment";
import type { Translate } from "../i18n/index";
import type {
  ContactRowLike,
  LocalNostrMessage as Msg,
} from "../types/appTypes";
import { normalizeNpubIdentifier } from "../utils/nostrNpub";
import { getFieldLabelKey, getSpdField } from "./bankPaymentForm";
import { readUnknownContactIdPubkey } from "./contactIdentity";
import * as PM from "./privateImageMessage";
export interface BankPaymentOfferEntry {
  info: PP.BankPaymentOfferInfo;
  message: Msg;
}
const at = (e: BankPaymentOfferEntry) =>
  e.info.statusUpdatedAtSec || e.message.createdAtSec || 0;
export const compareEntries = (
  a: BankPaymentOfferEntry,
  b: BankPaymentOfferEntry,
): number =>
  PP.bankPaymentOfferStatusRank(a.info.status) -
    PP.bankPaymentOfferStatusRank(b.info.status) || at(a) - at(b);
export const findOfferEntries = (
  msgs: readonly Msg[],
  offerId: string,
): BankPaymentOfferEntry[] => {
  const id = offerId.trim();
  return msgs.flatMap((message) => {
    const info = PP.decodeBankPaymentOffer(message.content);
    return info?.offerId === id && message.contactId.trim()
      ? [{ info, message }]
      : [];
  });
};
export const findPaymentConfirmation = (
  offerMsgs: readonly Msg[],
  chatMsgs: readonly Msg[],
  chatId: string,
  offerId: string,
): { message: Msg; payload: PM.PrivateImageMessagePayload } | null => {
  const cid = chatId.trim();
  const oid = offerId.trim();
  const paid = new Set(
    offerMsgs.flatMap((m) => {
      if (m.contactId.trim() !== cid) return [];
      const info = PP.decodeBankPaymentOffer(m.content);
      const rid = (m.rumorId ?? "").trim();
      const ok =
        info?.offerId === oid &&
        (info.status === "bank_paid" || info.status === "settled");
      return ok && rid ? [rid] : [];
    }),
  );
  let best: { message: Msg; payload: PM.PrivateImageMessagePayload } | null =
    null;
  for (const m of chatMsgs) {
    if (m.contactId.trim() !== cid) continue;
    if (
      !paid.has((m.replyToId ?? "").trim()) &&
      !paid.has((m.rootMessageId ?? "").trim())
    )
      continue;
    const payload = PM.parsePrivateImageMessage(m.content);
    if (payload && (!best || m.createdAtSec >= best.message.createdAtSec))
      best = { message: m, payload };
  }
  return best;
};
const KEYS: readonly PP.BankPaymentFieldKey[] = [
  "RN",
  "ACC",
  "BIC",
  "RF",
  "X-VS",
  "X-SS",
  "X-KS",
  "MSG",
  "DT",
];
export const buildPaymentRows = (p: PP.BankPayment, t: Translate) => {
  const amt = [getSpdField(p, "AM"), getSpdField(p, "CC")]
    .filter(Boolean)
    .join(" ");
  return [
    ...(amt ? [{ key: "AM", label: t("spdPaymentAmount"), value: amt }] : []),
    ...KEYS.flatMap((key) => {
      const value = getSpdField(p, key);
      return value
        ? [{ key, label: t(getFieldLabelKey(p.format, key)), value }]
        : [];
    }),
  ];
};
export const queuedBankPaymentOfferRecipients = (
  rec: PP.BankPaymentOfferStaggerRecord,
  contacts: readonly ContactRowLike[],
  entries: readonly BankPaymentOfferEntry[],
): { contact: ContactRowLike | null; peer: Pubkey }[] => {
  const byPk = new Map<string, ContactRowLike>();
  for (const c of contacts) {
    const npub = normalizeNpubIdentifier(c.npub ?? "");
    const pk =
      (npub ? decodeNpub(npub) : null) ?? readUnknownContactIdPubkey(c.id);
    if (pk) byPk.set(pk, c);
  }
  const offered = new Set(entries.map((e) => e.message.contactId.trim()));
  return rec.pending.flatMap(({ peer }) => {
    const contact = byPk.get(peer) ?? null;
    return contact && offered.has((contact.id ?? "").trim())
      ? []
      : [{ contact, peer }];
  });
};
