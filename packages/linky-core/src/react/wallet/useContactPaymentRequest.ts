import type { ContactId } from "@linky-fit/linksync";
import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { transactionIdForRequest } from "@linky-fit/linksync";
import React from "react";
import type { Translate } from "../../i18n/index";
import { buildCashuPaymentRequestMessage } from "../../lib/paymentRequestMessage";
import type {
  ContactRowLike,
  LoggedPaymentEventParams,
} from "../../types/appTypes";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { makeLocalId } from "../../utils/validation";
import type { ChatSendOutcome } from "../messages/useSendChatMessage";
import { useReadNavIntent } from "../navIntents";
import { useOwnNprofile } from "./useOwnNprofile";
import { useRequestMintUrls } from "./useRequestMintUrls";

interface UseContactPaymentRequestParams {
  currentNpub: string | null;
  /** Where the screen goes once the request is on its way: the contact's conversation or detail. */
  leaveTo: (destination: "chat" | "contact", contactId: ContactId) => void;
  logPaymentEvent: (event: LoggedPaymentEventParams) => void;
  /** The build's mint, standing in for an unchosen default. */
  mainMintUrl: string;
  payAmount: string;
  /** The contact the pay screen asks; null off that screen. */
  contactId: ContactId | null;
  selectedContact: ContactRowLike | null;
  sendChatMessage: (options: {
    clearDraft: boolean;
    text: string;
  }) => Promise<ChatSendOutcome>;
  setStatus: (message: string | null) => void;
  t: Translate;
}

/** Sends the selected contact a payment request message for `payAmount`. */
export const useContactPaymentRequest = ({
  currentNpub,
  leaveTo,
  logPaymentEvent,
  mainMintUrl,
  payAmount,
  contactId,
  selectedContact,
  sendChatMessage,
  setStatus,
  t,
}: UseContactPaymentRequestParams) => {
  const readContactPayBackToChat = useReadNavIntent("contactPayBackToChat");
  const requestMints = useRequestMintUrls(mainMintUrl);
  const ownNprofile = useOwnNprofile(currentNpub);

  return React.useCallback(
    async (options?: { note?: string | null }) => {
      if (contactId === null) return;
      if (!selectedContact) return;

      const note = (options?.note ?? "").trim() || null;
      const amountSat = Number.parseInt(payAmount.trim(), 10);
      if (!Number.isFinite(amountSat) || amountSat <= 0) {
        setStatus(t("payInvalidAmount"));
        return;
      }
      if (!normalizeNpubIdentifier(selectedContact.npub ?? "")) {
        setStatus(t("chatMissingContactNpub"));
        return;
      }
      if (!ownNprofile) {
        setStatus(t("profileMissingNpub"));
        return;
      }
      const recipientNprofile = ownNprofile;
      const requestId = PaymentRequestId.make(makeLocalId());
      const requestText = buildCashuPaymentRequestMessage({
        amount: amountSat,
        description: note,
        mintUrls: requestMints,
        recipientNprofile,
        requestId,
      });
      const outcome = await sendChatMessage({
        clearDraft: false,
        text: requestText,
      });
      if (outcome !== "enqueued") return;

      logPaymentEvent({
        amount: amountSat,
        contactId,
        details: {
          mintUrls: requestMints,
          recipientNprofile,
          requestId,
          requestText,
        },
        direction: "in",
        method: "cashu_chat",
        mint: requestMints[0] ?? null,
        note,
        paymentType: "request_sent",
        status: "ok",
        transactionId: transactionIdForRequest(requestId),
        unit: "sat",
      });
      leaveTo(
        (readContactPayBackToChat() ?? "") === contactId ? "chat" : "contact",
        contactId,
      );
    },
    [
      leaveTo,
      logPaymentEvent,
      payAmount,
      ownNprofile,
      readContactPayBackToChat,
      requestMints,
      contactId,
      selectedContact,
      sendChatMessage,
      setStatus,
      t,
    ],
  );
};
