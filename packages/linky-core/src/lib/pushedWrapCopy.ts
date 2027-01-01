import type {
  AppMessageReceived,
  ChatMessageReceived,
  Pubkey,
  WrapInboxEvent,
} from "@linky-fit/linkstr";

import {
  getBankPaymentReimbursementCopyForLanguage,
  getChatAttachmentCopyForLanguage,
  getChatTextNotificationCopyForLanguage,
  getReceivedMoneyCopyForLanguage,
} from "./cashuNotificationCopy";
import { operatorTransferUpdate } from "./onchainOperator";
import { getOnchainTransferUpdateCopyForLanguage } from "./onchainTransferPushCopy";
import { extractCashuTokenFromText } from "./tokenText";

/** What a notification says about a pushed wrap, read on the device that decrypted it. */
export interface PushedWrapCopy {
  readonly body: string;
  readonly isCashu: boolean;
  readonly isPaymentNotice: boolean;
  /** Null keeps the sender out of the title and the tap, e.g. for on-chain transfer updates. */
  readonly senderPubkey: Pubkey | null;
}

export interface PushedWrapCopyContext {
  readonly language: string | null | undefined;
  readonly operatorPubkey: Pubkey | null;
}

export const truncateNotificationBody = (value: string): string => {
  const normalized = value.trim();
  return normalized.length <= 140 ? normalized : `${normalized.slice(0, 140)}…`;
};

const proxyPaymentUpdate = (language: string | null | undefined) => {
  switch (language?.toLowerCase().split("-")[0]) {
    case "cs":
      return "Nová zpráva o zástupné platbě";
    case "sk":
      return "Nová správa o zástupnej platbe";
    case "de":
      return "Neue Nachricht zur stellvertretenden Zahlung";
    case "pt":
      return "Atualização do pagamento por procuração";
    default:
      return "Proxy payment update";
  }
};

const chatCopy = (
  event: ChatMessageReceived,
  language: string | null | undefined,
): PushedWrapCopy | null => {
  const { body } = event;
  const copy = (text: string, isCashu = false): PushedWrapCopy => ({
    body: text,
    isCashu,
    isPaymentNotice: false,
    senderPubkey: event.from,
  });
  if (
    body._tag === "TokenBody" ||
    (body._tag === "TextBody" && extractCashuTokenFromText(body.text) !== null)
  )
    return copy(getReceivedMoneyCopyForLanguage(language), true);
  if (body._tag === "ImageBody")
    return copy(
      getChatAttachmentCopyForLanguage(
        language,
        body.image.fileType === "application/pdf" ? "pdf" : "image",
      ),
    );
  if (body._tag !== "TextBody") return null;
  return copy(
    truncateNotificationBody(
      getChatTextNotificationCopyForLanguage(language, body.text),
    ),
  );
};

const onchainTransferCopy = (
  event: AppMessageReceived,
  { language, operatorPubkey }: PushedWrapCopyContext,
): PushedWrapCopy | null => {
  const update = operatorTransferUpdate(event, operatorPubkey);
  if (update === null) return null;
  return {
    body: getOnchainTransferUpdateCopyForLanguage(language, update),
    isCashu: false,
    isPaymentNotice: false,
    senderPubkey: null,
  };
};

/**
 * The notification copy for a pushed wrap the device decrypted. Own-copy
 * confirmations, reactions and dropped wraps have none, so the caller shows
 * its generic notification, as for a wrap it could not read.
 */
export const pushedWrapCopy = (
  event: WrapInboxEvent,
  context: PushedWrapCopyContext,
): PushedWrapCopy | null => {
  switch (event._tag) {
    case "PaymentNoticeReceived":
      return {
        body:
          event.context === "bank_payment_offer"
            ? getBankPaymentReimbursementCopyForLanguage(context.language)
            : getReceivedMoneyCopyForLanguage(context.language),
        isCashu: false,
        isPaymentNotice: true,
        senderPubkey: event.from,
      };
    case "BankOfferSnapshotReceived":
      return {
        body: proxyPaymentUpdate(context.language),
        isCashu: false,
        isPaymentNotice: false,
        senderPubkey: event.from,
      };
    case "ChatMessageReceived":
      return chatCopy(event, context.language);
    case "AppMessageReceived":
      return onchainTransferCopy(event, context);
    default:
      return null;
  }
};
