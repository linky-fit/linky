import * as Links from "@linky-fit/linkstr-react";
import type { Translate } from "@linky-fit/linky-core/i18n/index";
import * as LC from "@linky-fit/linky-core/lib/chat";
import { QUICK_REACTION_EMOJIS } from "@linky-fit/linky-core/lib/reactionEmojis";
import { buildLinkyPaymentRequestDeclineMessage } from "@linky-fit/linky-core/lib/wallet";
import { useAttachedListing } from "@linky-fit/linky-core/react/collaboration";
import type { ChatSelectedContact } from "@linky-fit/linky-core/react/contacts";
import * as RM from "@linky-fit/linky-core/react/messages";
import * as R from "@linky-fit/linky-core/react/misc";
import * as SM from "@linky-fit/linky-core/state/messages";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session";
import type { LocalNostrMessage as Msg } from "@linky-fit/linky-core/utils";
import type * as UI from "@linky-fit/ui";
import { Atom } from "effect/reactivity";
import * as React from "react";
import { useCopyText } from "../contacts/helpers";
import * as Att from "../files/attachments";
import { uploadStagedFile } from "../files/usePickFiles";
import type { StagedFile } from "../platform/platformShared";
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
        if (!set.size) subs.delete(id);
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
  const sub = React.useCallback(
    (fn: () => void) => set.subscribe(id, fn),
    [id, set],
  );
  const read = React.useCallback(() => set.has(id), [id, set]);
  return React.useSyncExternalStore(sub, read, read);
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
  React.useSyncExternalStore(s.subscribe, s.get, s.get);
export type AttachmentActions = NonNullable<
  ReturnType<typeof Att.useAttachmentActions>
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
type MenuAction = UI.MessageContextMenuAction;
const act = (
  icon: MenuAction["icon"],
  label: string,
  onPress: () => void,
  extra?: Partial<MenuAction>,
): MenuAction => ({ icon, label, onPress, testID: "message-action", ...extra });
export const messageActions = (
  t: Translate,
  p: MessageActionsProps,
): MenuAction[] => {
  const f = p.fileActions;
  const out: MenuAction[] = [];
  if (p.canReplyOrReact)
    out.push(
      act("Reply", t("chatReplyAction"), p.onReply, { immediate: true }),
    );
  if (p.canEdit)
    out.push(act("Pencil", t("chatEditAction"), p.onEdit, { immediate: true }));
  if (f?.canShare) out.push(act("Share2", t("share"), f.onShare));
  if (f) out.push(act("Download", f.saveLabel, f.onSave));
  if (p.canCopy) out.push(act("Copy", t("copy"), p.onCopy));
  if (p.canDelete)
    out.push(
      act("Trash2", t("chatDeleteAction"), p.onDelete, { destructive: true }),
    );
  return out;
};
export const liftedMessageMenu = (
  t: Translate,
  p: MessageActionsProps,
  lifted: {
    readonly liftKey: string;
    readonly outgoing: boolean;
    readonly preview: React.ReactNode;
    readonly onOpenCatalog: () => void;
  },
): UI.MessageContextMenuContent => ({
  liftKey: lifted.liftKey,
  preview: lifted.preview,
  side: lifted.outgoing ? "end" : "start",
  reactions: p.canReplyOrReact
    ? {
        label: t("chatReactAction"),
        emojis: QUICK_REACTION_EMOJIS,
        selected: p.reactedWith,
        onSelect: p.onReact,
        more: { label: t("chatMoreEmojis"), onPress: lifted.onOpenCatalog },
      }
    : undefined,
  actions: messageActions(t, p),
});
type ByChat<A> = Readonly<Record<string, A>>;
type ConvEdit = SM.EditChatContext & { readonly text: string };
const repliesAtom = Atom.keepAlive(Atom.make<ByChat<SM.ReplyContext>>({}));
const editsAtom = Atom.keepAlive(Atom.make<ByChat<ConvEdit>>({}));
const drop =
  (id: string) =>
  <A>(cur: ByChat<A>): ByChat<A> =>
    Object.fromEntries(Object.entries(cur).filter(([k]) => k !== id));
const replyIn = (msgs: ReadonlyArray<Msg>, r?: SM.ReplyContext) =>
  r && msgs.some((m) => (m.rumorId ?? "").trim() === r.replyToId) ? r : null;
const replyFor = (m: Msg): SM.ReplyContext | null => {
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
const privateImages: RM.ChatPrivateImages<StagedFile> = {
  rejectionOf: LC.getChatAttachmentRejection,
  upload: uploadStagedFile,
};
export const useChatActions = (
  chatId: string,
  contact: ChatSelectedContact | null,
  chatMessages: ReadonlyArray<Msg>,
  onSent: () => void,
) => {
  const { t } = R.useTranslation();
  const registry = React.useContext(Links.RegistryContext);
  const setStatus = R.useSetStatus();
  const pushToast = R.usePushToast();
  const copyText = useCopyText();
  const chatWrites = Links.useAtomSuspense(SM.chatWritesAtom).value;
  const currentNsec = Links.useAtomValue(currentNsecAtom);
  const [draft, setDraft] = RM.useChatDraft(chatId);
  const [replies, setReplies] = Links.useAtom(repliesAtom);
  const [edits, setEdits] = Links.useAtom(editsAtom);
  const latestMsgs = R.useLatest(chatMessages);
  const listing = useAttachedListing(chatId);
  const [chatSendIsBusy, setChatSendIsBusy] = Links.useAtom(
    SM.chatSendBusyAtom,
  );
  const reactionsByMessageId = Links.useAtomValue(SM.reactionsByMessageIdAtom);
  const writes = RM.useMessageWrites({
    conversations: R.useConversationsRepository(),
    unknownSenders: R.useUnknownSendersRepository(),
  });
  const attachments = Att.useStagedAttachments(chatId);
  const replyContext = replyIn(chatMessages, replies[chatId]);
  const rawEdit = edits[chatId];
  const editContext =
    rawEdit &&
    chatMessages.some(
      (m) => m.id === rawEdit.messageId && m.direction === "out",
    )
      ? rawEdit
      : null;
  const setReplyContext = React.useCallback<
    React.Dispatch<React.SetStateAction<SM.ReplyContext | null>>
  >(
    (next) =>
      setReplies((cur) => {
        const v = typeof next === "function" ? next(cur[chatId] ?? null) : next;
        return v === null ? drop(chatId)(cur) : { ...cur, [chatId]: v };
      }),
    [chatId, setReplies],
  );
  const cancelEdit = React.useCallback<
    React.Dispatch<React.SetStateAction<SM.EditChatContext | null>>
  >(() => setEdits(drop(chatId)), [chatId, setEdits]);
  const setEditText = React.useCallback<
    React.Dispatch<React.SetStateAction<string>>
  >(
    (next) =>
      setEdits((cur) => {
        const e = cur[chatId];
        if (!e) return cur;
        const text = typeof next === "function" ? next(e.text) : next;
        return { ...cur, [chatId]: { ...e, text } };
      }),
    [chatId, setEdits],
  );
  const readReplyContext = React.useCallback(
    () => replyIn(latestMsgs.current, registry.get(repliesAtom)[chatId]),
    [chatId, latestMsgs, registry],
  );
  const cancelReply = React.useCallback(
    () => setReplyContext(null),
    [setReplyContext],
  );
  const startReply = React.useCallback(
    (m: Msg) => {
      const next = replyFor(m);
      if (next) {
        setEdits(drop(chatId));
        setReplyContext(next);
      }
    },
    [chatId, setEdits, setReplyContext],
  );
  const startEdit = React.useCallback(
    (m: Msg) => {
      const [rumorId, messageId] = [(m.rumorId ?? "").trim(), m.id.trim()];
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
  const clear = React.useCallback(() => {
    cancelReply();
    cancelEdit(null);
  }, [cancelEdit, cancelReply]);
  const shared = {
    currentNsec,
    route: CHAT_ROUTE,
    selectedContact: contact,
    setStatus,
    t,
  };
  const sendChatMessage = RM.useSendChatMessage({
    ...shared,
    appendLocalNostrMessage: chatWrites.appendLocalNostrMessage,
    attachedListing: listing.attached,
    chatDraft: draft,
    chatSendIsBusy,
    clearAttachedListing: listing.clear,
    replyContext,
    readReplyContext,
    setReplyContext,
    setChatDraft: setDraft,
    setChatSendIsBusy,
    triggerChatScrollToBottom: onSent,
    updateLocalNostrMessage: chatWrites.updateLocalNostrMessage,
    privateImages,
  });
  const sendStagedFile = React.useCallback(
    async (imageFile: StagedFile, rc?: SM.ReplyContext | null) =>
      (await sendChatMessage({
        clearDraft: false,
        clearReplyContext: true,
        imageFile,
        ...(rc ? { replyContext: rc } : {}),
      })) !== "failed",
    [sendChatMessage],
  );
  const sendFileReply = React.useCallback(
    (file: StagedFile, m: Msg) =>
      Att.sendFileOnce(file, (picked) => sendStagedFile(picked, replyFor(m))),
    [sendStagedFile],
  );
  const editChatMessage = RM.useEditChatMessage({
    ...shared,
    chatDraft: editContext?.text ?? "",
    chatSendIsBusy,
    editContext,
    setChatDraft: setEditText,
    setChatSendIsBusy,
    setEditContext: cancelEdit,
    updateLocalNostrMessage: chatWrites.updateLocalNostrMessage,
  });
  const runningRef = React.useRef(false);
  const heldUntilRef = React.useRef(0);
  const sendDeps = R.useLatest({
    attachments,
    draft,
    editChatMessage,
    editContext,
    attached: listing.attached,
    sendChatMessage,
    sendStagedFile,
    t,
  });
  const send = React.useCallback(async () => {
    if (runningRef.current || Date.now() < heldUntilRef.current) return;
    runningRef.current = true;
    const d = sendDeps.current;
    try {
      if (d.editContext) {
        const cur = registry.get(editsAtom)[chatId];
        if (
          cur &&
          latestMsgs.current.some(
            (m) => m.id === cur.messageId && LC.canEditChatMessage(m),
          )
        )
          await d.editChatMessage();
        else {
          const text = cur?.text ?? "";
          setEdits(drop(chatId));
          if (text.trim()) setDraft((v) => (v.trim() ? `${v}\n${text}` : text));
          pushToast(d.t("chatEditNoLongerPossible"));
          heldUntilRef.current = Date.now() + RECOVERED_DRAFT_HOLD_MS;
        }
      } else {
        if (d.attachments.files.length > 0) {
          const ok = await Att.sendStagedFiles(
            chatId,
            d.attachments.files,
            (f) => d.sendStagedFile(f),
            d.attachments.remove,
          );
          if (!ok || (!d.draft.trim() && d.attached === null)) return;
        }
        await d.sendChatMessage();
      }
    } finally {
      runningRef.current = false;
    }
  }, [chatId, latestMsgs, pushToast, registry, sendDeps, setDraft, setEdits]);
  const declinePaymentRequest = React.useCallback(
    async (m: Msg) => {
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
  const sendReaction = RM.useSendReaction({
    ...shared,
    appendLocalNostrReaction: writes.appendLocalNostrReaction,
    reactionsByMessageId,
    softDeleteLocalNostrReaction: writes.softDeleteLocalNostrReaction,
    updateLocalNostrReaction: writes.updateLocalNostrReaction,
  });
  const react = React.useCallback(
    (m: Msg, emoji: string) => {
      const [messageRumorId, messageAuthorPubkey] = [
        (m.rumorId ?? "").trim(),
        m.pubkey.trim(),
      ];
      if (messageRumorId && messageAuthorPubkey)
        void sendReaction({
          emoji,
          messageAuthorPubkey,
          messageRumorId,
          targetKind: LC.parsePrivateImageMessage(m.content) ? "image" : "text",
        });
    },
    [sendReaction],
  );
  const deleteMessage = RM.useDeleteChatMessage({
    ...shared,
    markLocalNostrMessageDeleted: writes.markLocalNostrMessageDeleted,
  });
  const copy = React.useCallback(
    (m: Msg) => void copyText(RM.chatMessageCopyText(m.content, t)),
    [copyText, t],
  );
  return {
    attachments,
    chatSendIsBusy,
    composer: {
      clear,
      editContext,
      onCancelEdit: () => cancelEdit(null),
      onCancelReply: cancelReply,
      onEditChatMessage: startEdit,
      onReplyToChatMessage: startReply,
      replyContext,
      text: editContext?.text ?? draft,
      setText: editContext ? setEditText : setDraft,
    },
    copy,
    declinePaymentRequest,
    deleteMessage,
    listing,
    react,
    send,
    sendFileReply,
  };
};
