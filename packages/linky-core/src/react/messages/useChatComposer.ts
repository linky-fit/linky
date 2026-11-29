import { useAtom, useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import type { Translate } from "../../i18n/index";
import { chatMessagePlainText } from "../../lib/chatMessageDisplay";
import {
  parsePrivateImageMessage,
  privateImagePreviewText,
} from "../../lib/privateImageMessage";
import {
  chatDraftsAtom,
  chatSendBusyAtom,
  editContextAtom,
  replyContextAtom,
  withChatEntry,
} from "../../state/messages/chat";
import type { LocalNostrMessage } from "../../types/appTypes";

/** The unsent text of chat `chatId`; each chat keeps its own. */
export const useChatDraft = (
  chatId: string,
): [string, React.Dispatch<React.SetStateAction<string>>] => {
  const [drafts, setDrafts] = useAtom(chatDraftsAtom);
  const setChatDraft = React.useCallback(
    (next: React.SetStateAction<string>) =>
      setDrafts((current) =>
        withChatEntry(
          chatId,
          typeof next === "function" ? next(current[chatId] ?? "") : next,
        )(current),
      ),
    [chatId, setDrafts],
  );
  return [drafts[chatId] ?? "", setChatDraft];
};

/** Sets the unsent text of any chat, as opening a chat with a drafted greeting does. */
export const useSetChatDraftOf = (): ((
  chatId: string,
  draft: string,
) => void) => {
  const setDrafts = useAtomSet(chatDraftsAtom);
  return React.useCallback(
    (chatId, draft) => setDrafts(withChatEntry(chatId, draft)),
    [setDrafts],
  );
};

/** The reply or edit in progress in the composer of chat `chatId`, and starting or cancelling one. */
export const useChatReplyEdit = (chatId: string) => {
  const [, setChatDraft] = useChatDraft(chatId);
  const [replyContext, setReplyContext] = useAtom(replyContextAtom);
  const [editContext, setEditContext] = useAtom(editContextAtom);
  const chatSendIsBusy = useAtomValue(chatSendBusyAtom);

  const onReplyToChatMessage = React.useCallback(
    (message: LocalNostrMessage) => {
      const rumorId = (message.rumorId ?? "").trim();
      if (!rumorId) return;
      setEditContext(null);
      setReplyContext({
        replyToId: rumorId,
        rootMessageId: (message.rootMessageId ?? "").trim() || rumorId,
        replyToContent: message.content.trim() || null,
      });
    },
    [setEditContext, setReplyContext],
  );

  const onEditChatMessage = React.useCallback(
    (message: LocalNostrMessage) => {
      const isOut = message.direction === "out";
      if (!isOut) return;
      const rumorId = (message.rumorId ?? "").trim();
      if (!rumorId) return;
      const messageId = message.id.trim();
      if (!messageId) return;

      setReplyContext(null);
      const content = message.content;
      setEditContext({
        messageId,
        rumorId,
        originalContent:
          (message.originalContent ?? "").trim() || content || "",
      });
      setChatDraft(content);
    },
    [setChatDraft, setEditContext, setReplyContext],
  );

  const onCancelReply = React.useCallback(() => {
    setReplyContext(null);
  }, [setReplyContext]);

  const onCancelEdit = React.useCallback(() => {
    setEditContext(null);
    setChatDraft("");
  }, [setChatDraft, setEditContext]);

  return {
    chatSendIsBusy,
    editContext,
    onCancelEdit,
    onCancelReply,
    onEditChatMessage,
    onReplyToChatMessage,
    replyContext,
  };
};

/** Clears the composer's reply and edit, as leaving or switching conversations does. */
export const useResetChatContexts = () => {
  const setReplyContext = useAtomSet(replyContextAtom);
  const setEditContext = useAtomSet(editContextAtom);
  return React.useCallback(() => {
    setReplyContext(null);
    setEditContext(null);
  }, [setEditContext, setReplyContext]);
};

/** What copying a message puts on the clipboard: a private image as its preview text, a shared listing as its note or title. */
export const chatMessageCopyText = (content: string, t: Translate): string => {
  const privateImage = parsePrivateImageMessage(content);
  return privateImage
    ? privateImagePreviewText(t, privateImage)
    : chatMessagePlainText(content);
};
