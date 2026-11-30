import { RegistryContext, useAtom } from "@linky-fit/linkstr-react";
import { canEditChatMessage } from "@linky-fit/linky-core/lib/chatMessageViewModels";
import { useChatDraft } from "@linky-fit/linky-core/react/messages/useChatComposer";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import type {
  EditChatContext,
  ReplyContext,
} from "@linky-fit/linky-core/state/messages/chat";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { Atom } from "effect/reactivity";
import {
  useCallback,
  useContext,
  useMemo,
  type Dispatch,
  type SetStateAction,
} from "react";

/** An own message being edited, with the edited text, which stays apart from the chat's draft. */
export interface ConversationEdit extends EditChatContext {
  readonly text: string;
}

type ByChat<A> = Readonly<Record<string, A>>;

const repliesAtom = Atom.keepAlive(Atom.make<ByChat<ReplyContext>>({}));
const editsAtom = Atom.keepAlive(Atom.make<ByChat<ConversationEdit>>({}));

const withEntry =
  <A>(chatId: string, value: A) =>
  (current: ByChat<A>): ByChat<A> => ({ ...current, [chatId]: value });

const withoutEntry =
  (chatId: string) =>
  <A>(current: ByChat<A>): ByChat<A> =>
    Object.fromEntries(Object.entries(current).filter(([id]) => id !== chatId));

const replyIn = (
  messages: ReadonlyArray<LocalNostrMessage>,
  reply: ReplyContext | undefined,
): ReplyContext | null =>
  reply !== undefined &&
  messages.some((message) => (message.rumorId ?? "").trim() === reply.replyToId)
    ? reply
    : null;

const editIn = (
  messages: ReadonlyArray<LocalNostrMessage>,
  edit: ConversationEdit | undefined,
): ConversationEdit | null =>
  edit !== undefined &&
  messages.some(
    (message) => message.id === edit.messageId && message.direction === "out",
  )
    ? edit
    : null;

/**
 * The composer of conversation `chatId`: its draft, and the reply or edit in
 * progress, each kept per conversation. A reply or edit whose message is not
 * among `messages` counts as none, so a send never carries another
 * conversation's reference. While an edit runs the composer holds its text,
 * and the draft waits unchanged until the edit is sent or cancelled.
 */
export const useConversationComposer = (
  chatId: string,
  messages: ReadonlyArray<LocalNostrMessage>,
) => {
  const registry = useContext(RegistryContext);
  const [draft, setDraft] = useChatDraft(chatId);
  const [replies, setReplies] = useAtom(repliesAtom);
  const [edits, setEdits] = useAtom(editsAtom);
  const latestMessages = useLatest(messages);

  const replyContext = replyIn(messages, replies[chatId]);
  const editContext = editIn(messages, edits[chatId]);

  const editIsSendable = useCallback(() => {
    const edit = registry.get(editsAtom)[chatId];
    return (
      edit !== undefined &&
      latestMessages.current.some(
        (message) =>
          message.id === edit.messageId && canEditChatMessage(message),
      )
    );
  }, [chatId, latestMessages, registry]);
  const readReplyContext = useCallback(
    () => replyIn(latestMessages.current, registry.get(repliesAtom)[chatId]),
    [chatId, latestMessages, registry],
  );
  const setReplyContext = useCallback<
    Dispatch<SetStateAction<ReplyContext | null>>
  >(
    (next) =>
      setReplies((current) => {
        const reply =
          typeof next === "function" ? next(current[chatId] ?? null) : next;
        return reply === null
          ? withoutEntry(chatId)(current)
          : withEntry(chatId, reply)(current);
      }),
    [chatId, setReplies],
  );
  // The edit hook only ever ends an edit, so any value it sets clears this one.
  const endEdit = useCallback<Dispatch<SetStateAction<EditChatContext | null>>>(
    () => setEdits(withoutEntry(chatId)),
    [chatId, setEdits],
  );
  const setEditText = useCallback<Dispatch<SetStateAction<string>>>(
    (next) =>
      setEdits((current) => {
        const edit = current[chatId];
        if (edit === undefined) return current;
        const text = typeof next === "function" ? next(edit.text) : next;
        return withEntry(chatId, { ...edit, text })(current);
      }),
    [chatId, setEdits],
  );

  const onReplyToChatMessage = useCallback(
    (message: LocalNostrMessage) => {
      const rumorId = (message.rumorId ?? "").trim();
      if (!rumorId) return;
      setEdits(withoutEntry(chatId));
      setReplyContext({
        replyToId: rumorId,
        rootMessageId: (message.rootMessageId ?? "").trim() || rumorId,
        replyToContent: message.content.trim() || null,
      });
    },
    [chatId, setEdits, setReplyContext],
  );
  const onEditChatMessage = useCallback(
    (message: LocalNostrMessage) => {
      const rumorId = (message.rumorId ?? "").trim();
      const messageId = message.id.trim();
      if (message.direction !== "out" || !rumorId || !messageId) return;
      setReplyContext(null);
      setEdits(
        withEntry(chatId, {
          messageId,
          rumorId,
          originalContent:
            (message.originalContent ?? "").trim() || message.content,
          text: message.content,
        }),
      );
    },
    [chatId, setEdits, setReplyContext],
  );
  const onCancelReply = useCallback(
    () => setReplyContext(null),
    [setReplyContext],
  );
  const onCancelEdit = useCallback(
    () => setEdits(withoutEntry(chatId)),
    [chatId, setEdits],
  );
  /** Ends the edit with its text moved into the draft, after the draft's own text on a line of its own. */
  const endEditKeepingText = useCallback(() => {
    const text = registry.get(editsAtom)[chatId]?.text ?? "";
    setEdits(withoutEntry(chatId));
    if (!text.trim()) return;
    setDraft((draft) => (draft.trim() ? `${draft}\n${text}` : text));
  }, [chatId, registry, setDraft, setEdits]);
  const clear = useCallback(() => {
    onCancelReply();
    onCancelEdit();
  }, [onCancelEdit, onCancelReply]);

  return useMemo(
    () => ({
      clear,
      draft,
      editContext,
      editIsSendable,
      endEdit,
      endEditKeepingText,
      onCancelEdit,
      onCancelReply,
      onEditChatMessage,
      onReplyToChatMessage,
      readReplyContext,
      replyContext,
      setDraft,
      setEditText,
      setReplyContext,
      /** What the composer field shows: the edited text while editing, else the draft. */
      text: editContext?.text ?? draft,
      setText: editContext ? setEditText : setDraft,
    }),
    [
      clear,
      draft,
      editContext,
      editIsSendable,
      endEdit,
      endEditKeepingText,
      onCancelEdit,
      onCancelReply,
      onEditChatMessage,
      onReplyToChatMessage,
      readReplyContext,
      replyContext,
      setDraft,
      setEditText,
      setReplyContext,
    ],
  );
};
