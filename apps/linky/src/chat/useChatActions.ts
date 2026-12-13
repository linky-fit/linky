import {
  RegistryContext,
  useAtom,
  useAtomSuspense,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import type { Translate } from "@linky-fit/linky-core/i18n/index";
import { canEditChatMessage } from "@linky-fit/linky-core/lib/chatMessageViewModels";
import { buildLinkyPaymentRequestDeclineMessage } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import { parsePrivateImageMessage } from "@linky-fit/linky-core/lib/privateImageMessage";
import { getChatAttachmentRejection } from "@linky-fit/linky-core/lib/privateImageUpload";
import { QUICK_REACTION_EMOJIS } from "@linky-fit/linky-core/lib/reactionEmojis";
import { useAttachedListing } from "@linky-fit/linky-core/react/collaboration/useSharedListing";
import type { ChatSelectedContact } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import {
  chatMessageCopyText,
  useChatDraft,
} from "@linky-fit/linky-core/react/messages/useChatComposer";
import { useDeleteChatMessage } from "@linky-fit/linky-core/react/messages/useDeleteChatMessage";
import { useEditChatMessage } from "@linky-fit/linky-core/react/messages/useEditChatMessage";
import { useMessageWrites } from "@linky-fit/linky-core/react/messages/useMessageWrites";
import {
  useSendChatMessage,
  type ChatPrivateImages,
} from "@linky-fit/linky-core/react/messages/useSendChatMessage";
import { useSendReaction } from "@linky-fit/linky-core/react/messages/useSendReaction";
import { usePushToast, useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import {
  useConversationsRepository,
  useUnknownSendersRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  chatSendBusyAtom,
  type EditChatContext,
  type ReplyContext,
} from "@linky-fit/linky-core/state/messages/chat";
import { chatWritesAtom } from "@linky-fit/linky-core/state/messages/chatWrites";
import { reactionsByMessageIdAtom } from "@linky-fit/linky-core/state/messages/readModel";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import type {
  MessageContextMenuAction,
  MessageContextMenuContent,
} from "@linky-fit/ui";
import { Atom } from "effect/reactivity";
import {
  useCallback,
  useContext,
  useRef,
  useSyncExternalStore,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useCopyText } from "../contacts/clipboard";
import { uploadStagedFile } from "../files/privateFileUpload";
import { sendFileOnce, sendStagedFiles } from "../files/sendOnce";
import { useStagedAttachments } from "../files/stagedAttachments";
import type { useAttachmentActions } from "../files/useAttachmentActions";
import type { StagedFile } from "../platform/stagedFile";

export interface MessageIdSet {
  readonly has: (id: string) => boolean;
  readonly subscribe: (id: string, fn: () => void) => () => void;
  readonly add: (ids: Iterable<string>) => void;
}

export const createMessageIdSet = (): MessageIdSet => {
  const ids = new Set<string>();
  const subs = new Map<string, Set<() => void>>();
  return {
    has: (id) => ids.has(id),
    subscribe: (id, fn) => {
      const set = subs.get(id) ?? new Set();
      subs.set(id, set.add(fn));
      return () => {
        set.delete(fn);
        if (set.size === 0) subs.delete(id);
      };
    },
    add: (added) => {
      for (const id of added) {
        if (ids.has(id)) continue;
        ids.add(id);
        subs.get(id)?.forEach((fn) => fn());
      }
    },
  };
};

export const useMessageIdIn = (set: MessageIdSet, id: string): boolean => {
  const sub = useCallback((fn: () => void) => set.subscribe(id, fn), [id, set]);
  const read = useCallback(() => set.has(id), [id, set]);
  return useSyncExternalStore(sub, read, read);
};

export interface ValueStore<T> {
  readonly get: () => T;
  readonly set: (v: T) => void;
  readonly subscribe: (fn: () => void) => () => void;
}

export const createValueStore = <T>(initial: T): ValueStore<T> => {
  let v = initial;
  const subs = new Set<() => void>();
  return {
    get: () => v,
    set: (next) => {
      if (Object.is(next, v)) return;
      v = next;
      subs.forEach((fn) => fn());
    },
    subscribe: (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
};

export const useStoreValue = <T>(s: ValueStore<T>): T =>
  useSyncExternalStore(s.subscribe, s.get, s.get);

export type AttachmentActions = NonNullable<
  ReturnType<typeof useAttachmentActions>
>;

export interface MessageActionsProps {
  readonly canCopy: boolean;
  readonly canDelete: boolean;
  readonly canEdit: boolean;
  readonly canReplyOrReact: boolean;
  readonly reactedWith: readonly string[];
  readonly onCopy: () => void;
  readonly onDelete: () => void;
  readonly onEdit: () => void;
  readonly onReact: (emoji: string) => void;
  readonly onReply: () => void;
  readonly fileActions: AttachmentActions | null;
}

export const messageActions = (
  t: Translate,
  p: MessageActionsProps,
): MessageContextMenuAction[] => {
  const f = p.fileActions;
  const entries: (MessageContextMenuAction | false | null | undefined)[] = [
    p.canReplyOrReact && {
      icon: "Reply",
      label: t("chatReplyAction"),
      immediate: true,
      onPress: p.onReply,
    },
    p.canEdit && {
      icon: "Pencil",
      label: t("chatEditAction"),
      immediate: true,
      onPress: p.onEdit,
    },
    f?.canShare && { icon: "Share2", label: t("share"), onPress: f.onShare },
    f && { icon: "Download", label: f.saveLabel, onPress: f.onSave },
    p.canCopy && { icon: "Copy", label: t("copy"), onPress: p.onCopy },
    p.canDelete && {
      destructive: true,
      icon: "Trash2",
      label: t("chatDeleteAction"),
      onPress: p.onDelete,
    },
  ];
  return entries
    .filter((x): x is MessageContextMenuAction => Boolean(x))
    .map((a) => ({ ...a, testID: "message-action" }));
};

export const liftedMessageMenu = (
  t: Translate,
  props: MessageActionsProps,
  lifted: {
    readonly liftKey: string;
    readonly outgoing: boolean;
    readonly preview: ReactNode;
    readonly onOpenCatalog: () => void;
  },
): MessageContextMenuContent => ({
  liftKey: lifted.liftKey,
  preview: lifted.preview,
  side: lifted.outgoing ? "end" : "start",
  reactions: props.canReplyOrReact
    ? {
        label: t("chatReactAction"),
        emojis: QUICK_REACTION_EMOJIS,
        selected: props.reactedWith,
        onSelect: props.onReact,
        more: { label: t("chatMoreEmojis"), onPress: lifted.onOpenCatalog },
      }
    : undefined,
  actions: messageActions(t, props),
});

type ByChat<A> = Readonly<Record<string, A>>;
type ConversationEdit = EditChatContext & { readonly text: string };
const repliesAtom = Atom.keepAlive(Atom.make<ByChat<ReplyContext>>({}));
const editsAtom = Atom.keepAlive(Atom.make<ByChat<ConversationEdit>>({}));
const drop =
  (chatId: string) =>
  <A>(cur: ByChat<A>): ByChat<A> =>
    Object.fromEntries(Object.entries(cur).filter(([id]) => id !== chatId));

const replyIn = (
  msgs: ReadonlyArray<LocalNostrMessage>,
  r: ReplyContext | undefined,
): ReplyContext | null =>
  r && msgs.some((m) => (m.rumorId ?? "").trim() === r.replyToId) ? r : null;

const replyFor = (m: LocalNostrMessage): ReplyContext | null => {
  const id = (m.rumorId ?? "").trim();
  return id
    ? {
        replyToId: id,
        rootMessageId: (m.rootMessageId ?? "").trim() || id,
        replyToContent: m.content.trim() || null,
      }
    : null;
};

const CHAT_ROUTE = { kind: "chat" } as const;
// Hold sends 500ms after a cancelled edit restores to draft (exceeds Android 300ms double-tap + 200ms tap).
const RECOVERED_DRAFT_HOLD_MS = 500;
const privateImages: ChatPrivateImages<StagedFile> = {
  rejectionOf: getChatAttachmentRejection,
  upload: uploadStagedFile,
};

export const useChatActions = (
  chatId: string,
  contact: ChatSelectedContact | null,
  chatMessages: ReadonlyArray<LocalNostrMessage>,
  onSent: () => void,
) => {
  const { t } = useTranslation();
  const registry = useContext(RegistryContext);
  const setStatus = useSetStatus();
  const pushToast = usePushToast();
  const copyText = useCopyText();
  const chatWrites = useAtomSuspense(chatWritesAtom).value;
  const currentNsec = useAtomValue(currentNsecAtom);
  const [draft, setDraft] = useChatDraft(chatId);
  const [replies, setReplies] = useAtom(repliesAtom);
  const [edits, setEdits] = useAtom(editsAtom);
  const latestMsgs = useLatest(chatMessages);
  const listing = useAttachedListing(chatId);
  const [chatSendIsBusy, setChatSendIsBusy] = useAtom(chatSendBusyAtom);
  const reactionsByMessageId = useAtomValue(reactionsByMessageIdAtom);
  const writes = useMessageWrites({
    conversations: useConversationsRepository(),
    unknownSenders: useUnknownSendersRepository(),
  });
  const attachments = useStagedAttachments(chatId);

  const replyContext = replyIn(chatMessages, replies[chatId]);
  const rawEdit = edits[chatId];
  const editContext =
    rawEdit &&
    chatMessages.some(
      (m) => m.id === rawEdit.messageId && m.direction === "out",
    )
      ? rawEdit
      : null;

  const setReplyContext = useCallback<
    Dispatch<SetStateAction<ReplyContext | null>>
  >(
    (next) =>
      setReplies((cur) => {
        const val =
          typeof next === "function" ? next(cur[chatId] ?? null) : next;
        return val === null ? drop(chatId)(cur) : { ...cur, [chatId]: val };
      }),
    [chatId, setReplies],
  );
  const endEdit = useCallback<Dispatch<SetStateAction<EditChatContext | null>>>(
    () => setEdits(drop(chatId)),
    [chatId, setEdits],
  );
  const setEditText = useCallback<Dispatch<SetStateAction<string>>>(
    (next) =>
      setEdits((cur) => {
        const e = cur[chatId];
        return e
          ? {
              ...cur,
              [chatId]: {
                ...e,
                text: typeof next === "function" ? next(e.text) : next,
              },
            }
          : cur;
      }),
    [chatId, setEdits],
  );
  const readReplyContext = useCallback(
    () => replyIn(latestMsgs.current, registry.get(repliesAtom)[chatId]),
    [chatId, latestMsgs, registry],
  );
  const onCancelReply = useCallback(
    () => setReplyContext(null),
    [setReplyContext],
  );
  const onCancelEdit = useCallback(
    () => setEdits(drop(chatId)),
    [chatId, setEdits],
  );
  const onReplyToChatMessage = useCallback(
    (m: LocalNostrMessage) => {
      const next = replyFor(m);
      if (!next) return;
      setEdits(drop(chatId));
      setReplyContext(next);
    },
    [chatId, setEdits, setReplyContext],
  );
  const onEditChatMessage = useCallback(
    (m: LocalNostrMessage) => {
      const rumorId = (m.rumorId ?? "").trim();
      const messageId = m.id.trim();
      if (m.direction !== "out" || !rumorId || !messageId) return;
      setReplyContext(null);
      setEdits((cur) => ({
        ...cur,
        [chatId]: {
          messageId,
          rumorId,
          originalContent: (m.originalContent ?? "").trim() || m.content,
          text: m.content,
        },
      }));
    },
    [chatId, setEdits, setReplyContext],
  );
  const clear = useCallback(() => {
    onCancelReply();
    onCancelEdit();
  }, [onCancelEdit, onCancelReply]);

  const sendChatMessage = useSendChatMessage({
    appendLocalNostrMessage: chatWrites.appendLocalNostrMessage,
    attachedListing: listing.attached,
    chatDraft: draft,
    chatSendIsBusy,
    clearAttachedListing: listing.clear,
    currentNsec,
    route: CHAT_ROUTE,
    replyContext,
    readReplyContext,
    selectedContact: contact,
    setReplyContext,
    setChatDraft: setDraft,
    setChatSendIsBusy,
    setStatus,
    t,
    triggerChatScrollToBottom: onSent,
    updateLocalNostrMessage: chatWrites.updateLocalNostrMessage,
    privateImages,
  });
  const sendFileReply = useCallback(
    (file: StagedFile, m: LocalNostrMessage) => {
      const rc = replyFor(m);
      return sendFileOnce(
        file,
        async (picked) =>
          (await sendChatMessage({
            clearDraft: false,
            clearReplyContext: true,
            imageFile: picked,
            ...(rc ? { replyContext: rc } : {}),
          })) !== "failed",
      );
    },
    [sendChatMessage],
  );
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
    setChatDraft: setEditText,
    setChatSendIsBusy,
    setEditContext: endEdit,
    setStatus,
    t,
    updateLocalNostrMessage: chatWrites.updateLocalNostrMessage,
  });

  const runningRef = useRef(false);
  const heldUntilRef = useRef(0);
  const send = useCallback(async () => {
    if (runningRef.current || Date.now() < heldUntilRef.current) return;
    runningRef.current = true;
    try {
      if (editContext) {
        const cur = registry.get(editsAtom)[chatId];
        if (
          cur &&
          latestMsgs.current.some(
            (m) => m.id === cur.messageId && canEditChatMessage(m),
          )
        ) {
          await editChatMessage();
        } else {
          const text = cur?.text ?? "";
          setEdits(drop(chatId));
          if (text.trim()) setDraft((d) => (d.trim() ? `${d}\n${text}` : text));
          pushToast(t("chatEditNoLongerPossible"));
          heldUntilRef.current = Date.now() + RECOVERED_DRAFT_HOLD_MS;
        }
      } else {
        if (attachments.files.length > 0) {
          const allSent = await sendStagedFiles(
            chatId,
            attachments.files,
            sendStagedFile,
            attachments.remove,
          );
          if (!allSent || (!draft.trim() && listing.attached === null)) return;
        }
        await sendChatMessage();
      }
    } finally {
      runningRef.current = false;
    }
  }, [
    attachments,
    chatId,
    draft,
    editChatMessage,
    editContext,
    latestMsgs,
    listing.attached,
    pushToast,
    registry,
    sendChatMessage,
    sendStagedFile,
    setDraft,
    setEdits,
    t,
  ]);

  const declinePaymentRequest = useCallback(
    async (m: LocalNostrMessage) => {
      const rc = replyFor(m);
      if (rc)
        await sendChatMessage({
          clearDraft: false,
          replyContext: rc,
          text: buildLinkyPaymentRequestDeclineMessage(rc.replyToId),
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
    (m: LocalNostrMessage, emoji: string) => {
      const messageRumorId = (m.rumorId ?? "").trim();
      const messageAuthorPubkey = m.pubkey.trim();
      if (!messageRumorId || !messageAuthorPubkey) return;
      void sendReaction({
        emoji,
        messageAuthorPubkey,
        messageRumorId,
        targetKind: parsePrivateImageMessage(m.content) ? "image" : "text",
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
    (m: LocalNostrMessage) => void copyText(chatMessageCopyText(m.content, t)),
    [copyText, t],
  );

  const composer = {
    clear,
    editContext,
    onCancelEdit,
    onCancelReply,
    onEditChatMessage,
    onReplyToChatMessage,
    replyContext,
    text: editContext?.text ?? draft,
    setText: editContext ? setEditText : setDraft,
  };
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
