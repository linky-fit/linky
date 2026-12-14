import { useAtomValue } from "@linky-fit/linkstr-react";
import { formatChatMessagePreviewText } from "@linky-fit/linky-core/lib/chatMessageDisplay";
import {
  decodeNpubOnce,
  normalizePubkeyHex,
} from "@linky-fit/linky-core/lib/contactIdentity";
import { canEditChatMessage } from "@linky-fit/linky-core/lib/chatMessageViewModels";
import { isDeletedMessage } from "@linky-fit/linky-core/lib/deletedMessage";
import type { ChatSelectedContact } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import type { MessageInputHandle } from "@linky-fit/ui";
import {
  memo,
  useCallback,
  useImperativeHandle,
  useMemo,
  useRef,
  type Ref,
} from "react";
import { usePickFiles } from "../files/usePickFiles";
import { useKeyboardRevealSync } from "../navigation/keyboardMotion";
import { stageBrowserFile } from "../platform/pickedFiles";
import { ChatComposer, type ChatComposerProps } from "./ChatComposer";
import { ChatComposerSlot } from "./ChatComposerSlot";
import { useChatActions } from "./useChatActions";

type ChatActions = ReturnType<typeof useChatActions>;

/** The conversation commands that live with the composer, for the message list and menu to call. */
export interface ChatCommands extends Pick<
  ChatActions,
  "react" | "declinePaymentRequest" | "copy" | "deleteMessage"
> {
  /** Focuses the composer on a reply to `message`. */
  readonly reply: (message: LocalNostrMessage) => void;
  /** Turns the composer into an edit of `message`. */
  readonly edit: (message: LocalNostrMessage) => void;
  readonly clearDraft: () => void;
}

export interface ChatComposerContainerProps extends Pick<
  ChatComposerProps,
  | "payment"
  | "getCashuTokenMessageInfo"
  | "getMintIconUrl"
  | "getNpubMessageContactInfo"
> {
  readonly chatId: string;
  readonly contact: ChatSelectedContact;
  readonly chatMessages: LocalNostrMessage[];
  readonly hasRecipient: boolean;
  readonly formatDisplayedAmountText: (amount: number) => string;
  /** Called after a send, e.g. to scroll to the newest message. */
  readonly onSent: () => void;
  readonly commandsRef: Ref<ChatCommands>;
}

/** The composer with the draft it holds, the only part of the conversation that re-renders as the user types. */
export const ChatComposerContainer = memo(function ChatComposerContainer({
  chatId,
  contact,
  chatMessages,
  hasRecipient,
  formatDisplayedAmountText,
  onSent,
  commandsRef,
  payment,
  getCashuTokenMessageInfo,
  getMintIconUrl,
  getNpubMessageContactInfo,
}: ChatComposerContainerProps) {
  const { t } = useTranslation();
  const ownNpub = useAtomValue(currentNpubAtom);
  const actions = useChatActions(chatId, contact, chatMessages, onSent);
  const { composer } = actions;
  const input = useRef<MessageInputHandle>(null);
  const { progress: headerOpenProgress, arm: armHeaderReveal } =
    useKeyboardRevealSync();
  const pickAttachments = usePickFiles(
    { title: t("chatImageAttach"), multiple: true, accept: "imagesAndPdf" },
    actions.attachments.add,
  );

  const reply = useCallback(
    (message: LocalNostrMessage) => {
      armHeaderReveal();
      input.current?.focus();
      composer.onReplyToChatMessage(message);
    },
    [armHeaderReveal, composer],
  );
  const edit = useCallback(
    (message: LocalNostrMessage) => {
      armHeaderReveal();
      input.current?.focus();
      composer.onEditChatMessage(message);
    },
    [armHeaderReveal, composer],
  );
  const lastEditable = useMemo(
    () => chatMessages.findLast(canEditChatMessage),
    [chatMessages],
  );
  const { react, declinePaymentRequest, copy, deleteMessage } = actions;
  const clearDraft = composer.clear;
  useImperativeHandle(
    commandsRef,
    () => ({
      react,
      declinePaymentRequest,
      copy,
      deleteMessage,
      reply,
      edit,
      clearDraft,
    }),
    [
      clearDraft,
      copy,
      declinePaymentRequest,
      deleteMessage,
      edit,
      react,
      reply,
    ],
  );

  const replyPreviewText = useMemo(() => {
    const replyContext = composer.replyContext;
    if (replyContext?.replyToContent)
      return formatChatMessagePreviewText({
        content: replyContext.replyToContent,
        formatDisplayedAmountText,
        t,
      });
    if (!replyContext?.replyToId) return "";
    const replied = chatMessages.find(
      (message) => (message.rumorId ?? "").trim() === replyContext.replyToId,
    );
    return formatChatMessagePreviewText({
      content: replied?.content ?? "",
      deleted: replied ? isDeletedMessage(replied) : false,
      direction: replied?.direction ?? null,
      formatDisplayedAmountText,
      t,
    });
  }, [chatMessages, composer.replyContext, formatDisplayedAmountText, t]);

  const peer =
    normalizePubkeyHex(contact.unknownPubkeyHex) ??
    decodeNpubOnce(contact.npub ?? "");
  return (
    <ChatComposerSlot peer={peer}>
      <ChatComposer
        draft={composer.text}
        setDraft={composer.setText}
        sendBusy={actions.chatSendIsBusy}
        onSend={actions.send}
        canSend={
          hasRecipient &&
          !actions.chatSendIsBusy &&
          (Boolean(composer.text.trim()) ||
            ((actions.listing.attached !== null ||
              actions.attachments.files.length > 0) &&
              !composer.editContext))
        }
        replyContext={composer.replyContext}
        replyPreviewText={replyPreviewText}
        onCancelReply={composer.onCancelReply}
        editContext={composer.editContext}
        onCancelEdit={composer.onCancelEdit}
        onEditLast={lastEditable && (() => edit(lastEditable))}
        ownNpub={ownNpub}
        listing={{
          attached: actions.listing.attached,
          attach: actions.listing.attach,
          clear: actions.listing.clear,
        }}
        payment={payment}
        attachments={{
          files: actions.attachments.files,
          canAttach: hasRecipient && !composer.editContext,
          add: pickAttachments.pick,
          remove: actions.attachments.remove,
          paste: (files) =>
            actions.attachments.add(files.map(stageBrowserFile)),
        }}
        getCashuTokenMessageInfo={getCashuTokenMessageInfo}
        getMintIconUrl={getMintIconUrl}
        getNpubMessageContactInfo={getNpubMessageContactInfo}
        inputRef={input}
        headerOpenProgress={headerOpenProgress}
      />
      {pickAttachments.sheet}
    </ChatComposerSlot>
  );
});
