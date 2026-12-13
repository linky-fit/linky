import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { transactionIdForRequest, type ContactId } from "@linky-fit/linksync";
import type { Translate } from "../../i18n/index";
import { buildCashuPaymentRequestMessage as buildReq } from "../../lib/paymentRequestMessage";
import type * as T from "../../types/appTypes";
import { normalizeNpubIdentifier as normNpub } from "../../utils/nostrNpub";
import { makeLocalId } from "../../utils/validation";
import { useReadNavIntent } from "../helpers";
import type { ChatSendOutcome } from "../messages/useSendChatMessage";
import { useOwnNprofile } from "./useOwnNprofile";
import { useRequestMintUrls } from "./useRequestMintUrls";

type SendArg = { clearDraft: boolean; text: string };
export const useContactPaymentRequest = (p: {
  currentNpub: string | null;
  leaveTo: (dest: "chat" | "contact", id: ContactId) => void;
  logPaymentEvent: (e: T.LoggedPaymentEventParams) => void;
  mainMintUrl: string;
  payAmount: string;
  contactId: ContactId | null;
  selectedContact: T.ContactRowLike | null;
  sendChatMessage: (o: SendArg) => Promise<ChatSendOutcome>;
  setStatus: (m: string | null) => void;
  t: Translate;
}) => {
  const readBack = useReadNavIntent("contactPayBackToChat");
  const mintUrls = useRequestMintUrls(p.mainMintUrl);
  const recipientNprofile = useOwnNprofile(p.currentNpub);
  return async (opt?: { note?: string | null }) => {
    const { contactId: id, selectedContact: c, t, setStatus: set } = p;
    if (id === null || !c) return;
    const note = (opt?.note ?? "").trim() || null;
    const amount = Number.parseInt(p.payAmount.trim(), 10);
    if (!Number.isFinite(amount) || amount <= 0)
      return set(t("payInvalidAmount"));
    if (!normNpub(c.npub ?? "")) return set(t("chatMissingContactNpub"));
    if (!recipientNprofile) return set(t("profileMissingNpub"));
    const requestId = PaymentRequestId.make(makeLocalId());
    const requestText = buildReq({
      amount,
      description: note,
      mintUrls,
      recipientNprofile,
      requestId,
    });
    const msg = { clearDraft: false, text: requestText };
    if ((await p.sendChatMessage(msg)) !== "enqueued") return;
    const details = { mintUrls, recipientNprofile, requestId, requestText };
    p.logPaymentEvent({
      amount,
      contactId: id,
      details,
      direction: "in",
      method: "cashu_chat",
      mint: mintUrls[0] ?? null,
      note,
      status: "ok",
      transactionId: transactionIdForRequest(requestId),
      unit: "sat",
    });
    p.leaveTo((readBack() ?? "") === id ? "chat" : "contact", id);
  };
};
