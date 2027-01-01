import { decodeNpub, type Pubkey } from "@linky-fit/linkstr";
import {
  bankPaymentOfferStatusRank,
  decodeBankPaymentOffer,
  type BankPayment,
  type BankPaymentOfferInfo,
  type BankPaymentOfferStaggerRecord,
} from "@linky-fit/proxy-payment";
import type { Translate } from "../i18n/index";
import type { ContactRowLike, LocalNostrMessage } from "../types/appTypes";
import { normalizeNpubIdentifier } from "../utils/nostrNpub";
import { getSpdField } from "./bankPaymentForm";
import { readUnknownContactIdPubkey } from "./contactIdentity";
import {
  parsePrivateImageMessage,
  type PrivateImageMessagePayload,
} from "./privateImageMessage";

export interface BankPaymentOfferEntry {
  info: BankPaymentOfferInfo;
  message: LocalNostrMessage;
}

export interface BankPaymentFieldRow {
  key: string;
  label: string;
  value: string;
}

export interface BankPaymentConfirmation {
  message: LocalNostrMessage;
  payload: PrivateImageMessagePayload;
}

const getEntryTime = (entry: BankPaymentOfferEntry): number =>
  entry.info.statusUpdatedAtSec || entry.message.createdAtSec || 0;

/** By phase, then by deadline: one payer may have taken more time than the others. */
export const compareEntries = (
  left: BankPaymentOfferEntry,
  right: BankPaymentOfferEntry,
): number => {
  const rankDelta =
    bankPaymentOfferStatusRank(left.info.status) -
    bankPaymentOfferStatusRank(right.info.status);
  if (rankDelta !== 0) return rankDelta;

  return (
    (left.info.expiresAtSec ?? 0) - (right.info.expiresAtSec ?? 0) ||
    getEntryTime(left) - getEntryTime(right)
  );
};

// Offer rows are unique per contact and offer, so the thread is a plain lookup.
export const findOfferEntries = (
  messages: readonly LocalNostrMessage[],
  offerId: string,
): BankPaymentOfferEntry[] =>
  messages.flatMap((message) => {
    const info = decodeBankPaymentOffer(message.content);
    return info?.offerId === offerId.trim() && message.contactId.trim()
      ? [{ info, message }]
      : [];
  });

const contactPubkey = (contact: ContactRowLike): string | null => {
  const npub = normalizeNpubIdentifier(contact.npub ?? "");
  return (
    (npub ? decodeNpub(npub) : null) ?? readUnknownContactIdPubkey(contact.id)
  );
};

export const findPaymentConfirmation = (
  offerMessages: readonly LocalNostrMessage[],
  chatMessages: readonly LocalNostrMessage[],
  chatId: string,
  offerId: string,
): BankPaymentConfirmation | null => {
  const paymentMessageIds = new Set<string>();
  for (const message of offerMessages) {
    if (message.contactId.trim() !== chatId.trim()) continue;
    const info = decodeBankPaymentOffer(message.content);
    if (
      !info ||
      info.offerId !== offerId.trim() ||
      (!info.bankPaidAtSec && info.status !== "bank_paid")
    ) {
      continue;
    }
    const rumorId = (info.bankPaidId ?? message.rumorId ?? "").trim();
    if (rumorId) paymentMessageIds.add(rumorId);
  }

  let confirmation: BankPaymentConfirmation | null = null;
  for (const message of chatMessages) {
    if (message.contactId.trim() !== chatId.trim()) continue;
    const replyToId = (message.replyToId ?? "").trim();
    const rootMessageId = (message.rootMessageId ?? "").trim();
    if (
      !paymentMessageIds.has(replyToId) &&
      !paymentMessageIds.has(rootMessageId)
    ) {
      continue;
    }
    const payload = parsePrivateImageMessage(message.content);
    if (!payload) continue;
    if (
      !confirmation ||
      message.createdAtSec >= confirmation.message.createdAtSec
    ) {
      confirmation = { message, payload };
    }
  }
  return confirmation;
};

export const buildPaymentRows = (
  payment: BankPayment,
  t: Translate,
): BankPaymentFieldRow[] => {
  const rows: BankPaymentFieldRow[] = [];
  const amount = getSpdField(payment, "AM");
  const currency = getSpdField(payment, "CC");
  const amountText = [amount, currency].filter(Boolean).join(" ");
  if (amountText) {
    rows.push({
      key: "AM",
      label: t("spdPaymentAmount"),
      value: amountText,
    });
  }

  const addRow = (key: string, label: string) => {
    const value = getSpdField(payment, key);
    if (!value) return;
    rows.push({ key, label, value });
  };

  addRow("RN", t("spdPaymentRecipient"));
  addRow(
    "ACC",
    t(payment.format === "pix" ? "spdPaymentPixKey" : "spdPaymentAccount"),
  );
  addRow("BIC", t("spdPaymentBic"));
  addRow("RF", t("spdPaymentReference"));
  addRow("X-VS", t("spdPaymentVariableSymbol"));
  addRow("X-SS", t("spdPaymentSpecificSymbol"));
  addRow("X-KS", t("spdPaymentConstantSymbol"));
  addRow("MSG", t("spdPaymentMessage"));
  addRow("DT", t("spdPaymentDueDate"));

  return rows;
};

/** The recipients of a staggered offer still waiting for their send. */
export const queuedBankPaymentOfferRecipients = (
  record: BankPaymentOfferStaggerRecord,
  contacts: readonly ContactRowLike[],
  offerEntries: readonly BankPaymentOfferEntry[],
): { contact: ContactRowLike | null; peer: Pubkey }[] => {
  const contactByPubkey = new Map(
    contacts.flatMap((contact) => {
      const pubkey = contactPubkey(contact);
      return pubkey ? [[pubkey, contact] as const] : [];
    }),
  );
  const offeredContactIds = new Set(
    offerEntries.map((offerEntry) => offerEntry.message.contactId.trim()),
  );
  return record.pending.flatMap((recipient) => {
    const contact = contactByPubkey.get(recipient.peer) ?? null;
    return contact && offeredContactIds.has((contact.id ?? "").trim())
      ? []
      : [{ contact, peer: recipient.peer }];
  });
};
