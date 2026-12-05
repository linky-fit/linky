import {
  useAtom,
  useAtomSuspense,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import { buildLinkyPaymentRequestDeclineMessage } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import { parsePrivateImageMessage } from "@linky-fit/linky-core/lib/privateImageMessage";
import { getChatAttachmentRejection } from "@linky-fit/linky-core/lib/privateImageUpload";
import { useAttachedListing } from "@linky-fit/linky-core/react/collaboration/useSharedListing";
import type { ChatSelectedContact } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { chatMessageCopyText } from "@linky-fit/linky-core/react/messages/useChatComposer";
import { useDeleteChatMessage } from "@linky-fit/linky-core/react/messages/useDeleteChatMessage";
import { useEditChatMessage } from "@linky-fit/linky-core/react/messages/useEditChatMessage";
import { useMessageWrites } from "@linky-fit/linky-core/react/messages/useMessageWrites";
import {
  useSendChatMessage,
  type ChatPrivateImages,
} from "@linky-fit/linky-core/react/messages/useSendChatMessage";
import { useSendReaction } from "@linky-fit/linky-core/react/messages/useSendReaction";
import { usePushToast, useSetStatus } from "@linky-fit/linky-core/react/shell";
import {
  useConversationsRepository,
  useUnknownSendersRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { chatSendBusyAtom } from "@linky-fit/linky-core/state/messages/chat";
import { chatWritesAtom } from "@linky-fit/linky-core/state/messages/chatWrites";
import { reactionsByMessageIdAtom } from "@linky-fit/linky-core/state/messages/readModel";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { useCallback, useRef, type Dispatch, type SetStateAction } from "react";
import { useCopyText } from "../contacts/clipboard";
import { uploadStagedFile } from "../files/privateFileUpload";
import { sendFileOnce, sendStagedFiles } from "../files/sendOnce";
import { useStagedAttachments } from "../files/stagedAttachments";
import type { StagedFile } from "../platform/stagedFile";
import { useConversationComposer } from "./useConversationComposer";

// The send and edit hooks serve several screens; this one is always the conversation.
const CHAT_ROUTE = { kind: "chat" } as const;

/**
 * How long after an edit turns back into a draft a send is dropped: Android
 * counts a touch within 300 ms of the last one as a double tap, and a tap
 * lasts up to about 200 ms, so a press handled sooner began before the user
 * could have read the draft.
 */
const RECOVERED_DRAFT_HOLD_MS = 500;

const privateImages: ChatPrivateImages<StagedFile> = {
  rejectionOf: getChatAttachmentRejection,
  upload: uploadStagedFile,
};

/**
 * Sending, editing, reacting to, deleting and copying the messages of the
 * conversation with `contact`, whose loaded messages are `chatMessages`. A
 * send asked for while one runs is dropped, so a double tap sends once, and
 * text typed while it runs stays in the field; so is one asked for just
 * after an edit that can no longer be sent turned back into the draft.
 */
export const useChatActions = (
  chatId: string,
  contact: ChatSelectedContact | null,
  chatMessages: ReadonlyArray<LocalNostrMessage>,
  onSent: () => void,
) => {
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const pushToast = usePushToast();
  const copyText = useCopyText();
  const chatWrites = useAtomSuspense(chatWritesAtom).value;
  const currentNsec = useAtomValue(currentNsecAtom);
  const composer = useConversationComposer(chatId, chatMessages);
  const listing = useAttachedListing(chatId);
  const { draft: chatDraft, editContext, setDraft: setChatDraft } = composer;
  const [chatSendIsBusy, setChatSendIsBusy] = useAtom(chatSendBusyAtom);
  const reactionsByMessageId = useAtomValue(reactionsByMessageIdAtom);
  const writes = useMessageWrites({
    conversations: useConversationsRepository(),
    unknownSenders: useUnknownSendersRepository(),
  });

  const sentDraftRef = useRef<string | null>(null);
  const keepNewerDraft = useCallback<Dispatch<SetStateAction<string>>>(
    (next) =>
      setChatDraft((current) => {
        const value = typeof next === "function" ? next(current) : next;
        return value === "" && current !== sentDraftRef.current
          ? current
          : value;
      }),
    [setChatDraft],
  );
  const attachments = useStagedAttachments(chatId);
  const sendChatMessage = useSendChatMessage({
    appendLocalNostrMessage: chatWrites.appendLocalNostrMessage,
    attachedListing: listing.attached,
    chatDraft,
    chatSendIsBusy,
    clearAttachedListing: listing.clear,
    currentNsec,
    route: CHAT_ROUTE,
    replyContext: composer.replyContext,
    readReplyContext: composer.readReplyContext,
    selectedContact: contact,
    setReplyContext: composer.setReplyContext,
    setChatDraft: keepNewerDraft,
    setChatSendIsBusy,
    setStatus,
    t,
    triggerChatScrollToBottom: onSent,
    updateLocalNostrMessage: chatWrites.updateLocalNostrMessage,
    privateImages,
  });
  /** Sends a file as a reply to `message`, once however often asked, as a proxy payment's confirmation goes. */
  const sendFileReply = useCallback(
    (file: StagedFile, message: LocalNostrMessage) => {
      const replyToId = (message.rumorId ?? "").trim();
      return sendFileOnce(
        file,
        async (picked) =>
          (await sendChatMessage({
            clearDraft: false,
            clearReplyContext: true,
            imageFile: picked,
            ...(replyToId
              ? {
                  replyContext: {
                    replyToId,
                    rootMessageId:
                      (message.rootMessageId ?? "").trim() || replyToId,
                    replyToContent: message.content.trim() || null,
                  },
                }
              : {}),
          })) !== "failed",
      );
    },
    [sendChatMessage],
  );
  // A staged file goes as its own message, as in the Vite app, keeping the draft for the text that follows.
  const sendStagedFile = useCallback(
    async (file: StagedFile) =>
      (await sendChatMessage({
        clearDraft: false,
        clearReplyContext: true,
        imageFile: file,
      })) !== "failed",
    [sendChatMessage],
  );
  const editChatMessage = useEditChatMessage({
    chatDraft: editContext?.text ?? "",
    chatSendIsBusy,
    currentNsec,
    editContext,
    route: CHAT_ROUTE,
    selectedContact: contact,
    setChatDraft: composer.setEditText,
    setChatSendIsBusy,
    setEditContext: composer.endEdit,
    setStatus,
    t,
    updateLocalNostrMessage: chatWrites.updateLocalNostrMessage,
  });

  const runningRef = useRef(false);
  const heldUntilMsRef = useRef(0);
  const send = useCallback(async () => {
    if (runningRef.current || Date.now() < heldUntilMsRef.current) return;
    runningRef.current = true;
    try {
      if (editContext) {
        if (composer.editIsSendable()) await editChatMessage();
        else {
          composer.endEditKeepingText();
          pushToast(t("chatEditNoLongerPossible"));
          heldUntilMsRef.current = Date.now() + RECOVERED_DRAFT_HOLD_MS;
        }
      } else {
        if (attachments.files.length > 0) {
          const allSent = await sendStagedFiles(
            chatId,
            attachments.files,
            sendStagedFile,
            attachments.remove,
          );
          if (!allSent || (!chatDraft.trim() && listing.attached === null))
            return;
        }
        sentDraftRef.current = chatDraft;
        await sendChatMessage();
      }
    } finally {
      runningRef.current = false;
      sentDraftRef.current = null;
    }
  }, [
    attachments,
    chatDraft,
    chatId,
    composer,
    editChatMessage,
    editContext,
    listing.attached,
    pushToast,
    sendChatMessage,
    sendStagedFile,
    t,
  ]);

  const declinePaymentRequest = useCallback(
    async (message: LocalNostrMessage) => {
      const requestRumorId = (message.rumorId ?? "").trim();
      if (!requestRumorId) return;
      await sendChatMessage({
        clearDraft: false,
        replyContext: {
          replyToId: requestRumorId,
          rootMessageId: (message.rootMessageId ?? "").trim() || requestRumorId,
          replyToContent: message.content.trim() || null,
        },
        text: buildLinkyPaymentRequestDeclineMessage(requestRumorId),
      });
    },
    [sendChatMessage],
  );

  const sendReaction = useSendReaction({
    appendLocalNostrReaction: writes.appendLocalNostrReaction,
    currentNsec,
    reactionsByMessageId,
    route: CHAT_ROUTE,
    selectedContact: contact,
    setStatus,
    softDeleteLocalNostrReaction: writes.softDeleteLocalNostrReaction,
    t,
    updateLocalNostrReaction: writes.updateLocalNostrReaction,
  });
  const react = useCallback(
    (message: LocalNostrMessage, emoji: string) => {
      const messageRumorId = (message.rumorId ?? "").trim();
      const messageAuthorPubkey = message.pubkey.trim();
      if (!messageRumorId || !messageAuthorPubkey) return;
      void sendReaction({
        emoji,
        messageAuthorPubkey,
        messageRumorId,
        targetKind: parsePrivateImageMessage(message.content)
          ? "image"
          : "text",
      });
    },
    [sendReaction],
  );

  const deleteMessage = useDeleteChatMessage({
    currentNsec,
    markLocalNostrMessageDeleted: writes.markLocalNostrMessageDeleted,
    selectedContact: contact,
    setStatus,
    t,
  });

  const copy = useCallback(
    (message: LocalNostrMessage) =>
      void copyText(chatMessageCopyText(message.content, t)),
    [copyText, t],
  );

  return {
    attachments,
    chatSendIsBusy,
    composer,
    copy,
    declinePaymentRequest,
    deleteMessage,
    listing,
    react,
    send,
    sendFileReply,
  };
};
