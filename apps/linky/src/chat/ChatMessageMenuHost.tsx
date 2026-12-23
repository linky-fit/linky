import { moderationTargetAtom } from "@linky-fit/linky-core/react/contacts/useModeration";
import { useAtomSet } from "@linky-fit/linkstr-react";
import type { LocalNostrReaction } from "@linky-fit/linky-core/types/appTypes";
import { isRumorId, type Pubkey } from "@linky-fit/linkstr";
import { MessageDetails, type MessageDetailsData } from "./MessageDetails";
import type { ChatMessageViewModel } from "@linky-fit/linky-core/lib/chatMessageViewModels";
import { isDeletedMessage } from "@linky-fit/linky-core/lib/deletedMessage";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { MessageContextMenu, type MessageLift } from "@linky-fit/ui";
import {
  useCallback,
  useImperativeHandle,
  useState,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { useFocusEffect } from "expo-router";
import { Keyboard, Platform } from "react-native";
import { liftHaptic, selectionHaptic } from "../platform/haptics";
import type { ChatCommands } from "./ChatComposerContainer";
import { AttachmentActionsSource, MessageActionsSheet } from "./MessageActions";
import {
  liftedMessageMenu,
  type AttachmentActions,
  type MessageActionsProps,
} from "./messageMenu";

/** Opens a message's actions: lifted over the message after a native long press, in a sheet otherwise. */
export interface ChatMessageMenuHandle {
  readonly open: (messageId: string, lifted: boolean) => void;
}

interface OpenMenu {
  readonly messageId: string;
  readonly lifted: boolean;
  readonly catalogOpen: boolean;
}

const messageActionsOf = (
  viewModel: ChatMessageViewModel,
  commands: RefObject<ChatCommands | null>,
  fileActions: AttachmentActions | null,
): Omit<MessageActionsProps, "onDetails"> => {
  const { message } = viewModel;
  return {
    canCopy: !viewModel.privateImageInfo,
    canDelete: viewModel.canDelete,
    canEdit: viewModel.canEdit,
    canReplyOrReact: viewModel.canReplyOrReact,
    reactedWith: viewModel.reactions
      .filter((reaction) => reaction.reactedByMe)
      .map((reaction) => reaction.emoji),
    onCopy: () => commands.current?.copy(message),
    onDelete: () => void commands.current?.deleteMessage(message),
    onEdit: () => commands.current?.edit(message),
    onReact: (emoji) => commands.current?.react(message, emoji),
    onReply: () => commands.current?.reply(message),
    fileActions,
  };
};

/**
 * Covers the conversation in `children` with its message menu. The open menu is this component's own state, and
 * `children` is an element its parent made, so opening and closing the menu re-renders neither the list nor the composer.
 */
export function ChatMessageMenuHost({
  ref,
  lift,
  peerName,
  peer,
  reactions,
  viewModels,
  commands,
  conceal,
  renderPreview,
  children,
}: {
  readonly ref: Ref<ChatMessageMenuHandle>;
  readonly lift: MessageLift;
  readonly peerName: string;
  readonly peer: Pubkey | null;
  readonly reactions: ReadonlyMap<string, LocalNostrReaction[]>;
  /** The conversation's messages: an open menu follows its message and goes away with it. */
  readonly viewModels: ReadonlyArray<ChatMessageViewModel>;
  readonly commands: RefObject<ChatCommands | null>;
  readonly conceal: (row: ChatMessageViewModel) => boolean;
  readonly renderPreview: (viewModel: ChatMessageViewModel) => ReactElement;
  readonly children: ReactNode;
}) {
  return (
    <MessageMenuHost
      ref={ref}
      lift={lift}
      resolve={(id, fileActions) => {
        const row = viewModels.find(({ message }) => message.id === id);
        if (!row || isDeletedMessage(row.message)) return null;
        const { message } = row;
        const outgoing = message.direction === "out";
        return {
          outgoing,
          details: {
            id: isRumorId(message.rumorId) ? message.rumorId : null,
            sentAt: message.createdAtSec,
            edited: !!message.isEdited,
            pending: message.status === "pending",
            incoming: !outgoing,
            recipients: [
              {
                name: peerName,
                pubkey: peer,
                seen: row.isSeen,
                author: !outgoing,
              },
            ],
            reactions: (reactions.get(message.rumorId ?? "") ?? []).map(
              ({ wrapId, emoji, reactorPubkey, createdAtSec }) => ({
                id: isRumorId(wrapId) ? wrapId : null,
                emoji,
                reactorPubkey,
                createdAtSec,
              }),
            ),
          },
          preview: () => renderPreview(row),
          actions: messageActionsOf(row, commands, fileActions),
          file: conceal(row) ? null : row.privateImageInfo,
          rumorId: (row.message.rumorId ?? "").trim() || null,
        };
      }}
    >
      {children}
    </MessageMenuHost>
  );
}

export function MessageMenuHost({
  ref,
  lift,
  resolve,
  children,
}: {
  ref: Ref<ChatMessageMenuHandle>;
  lift: MessageLift;
  resolve: (
    id: string,
    fileActions: AttachmentActions | null,
  ) => {
    outgoing: boolean;
    preview: () => ReactElement;
    actions: Omit<MessageActionsProps, "onDetails">;
    details: MessageDetailsData;
    file?: ChatMessageViewModel["privateImageInfo"];
    rumorId?: string | null;
  } | null;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const showSafety = useAtomSet(moderationTargetAtom);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [open, setOpen] = useState<OpenMenu | null>(null);
  const [fileActions, setFileActions] = useState<AttachmentActions | null>(
    null,
  );
  useImperativeHandle(
    ref,
    () => ({
      open: (messageId, lifted) => {
        // The lifted menu dismisses the keyboard as it lifts, in `onLift`.
        if (!lifted) Keyboard.dismiss();
        setFileActions(null);
        setOpen({ messageId, lifted, catalogOpen: false });
      },
    }),
    [],
  );
  const close = useCallback(() => setOpen(null), []);
  const openCatalog = useCallback(
    () =>
      setOpen((menu) => menu && { ...menu, lifted: false, catalogOpen: true }),
    [],
  );
  const onLift = useCallback(() => {
    liftHaptic();
    Keyboard.dismiss();
  }, []);

  // A screen pushed over the conversation closes the menu, so it no longer takes Android back.
  useFocusEffect(
    useCallback(
      () => () => {
        close();
        setDetailsId(null);
      },
      [close],
    ),
  );

  const selected = open && resolve(open.messageId, fileActions);
  const author = selected?.details.recipients.find((r) => r.author)?.pubkey;
  const actions =
    open && selected
      ? {
          ...selected.actions,
          ...(author ? { onSafety: () => showSafety({ author }) } : {}),
          onDetails: () => setDetailsId(open.messageId),
        }
      : null;
  const details = detailsId && resolve(detailsId, null)?.details;
  return (
    <>
      {Platform.OS === "web" ? (
        children
      ) : (
        <MessageContextMenu
          lift={lift}
          menu={
            open?.lifted && selected && actions
              ? liftedMessageMenu(t, actions, {
                  liftKey: open.messageId,
                  outgoing: selected.outgoing,
                  preview: selected.preview(),
                  onOpenCatalog: openCatalog,
                })
              : null
          }
          closeLabel={t("close")}
          onLift={onLift}
          onHover={selectionHaptic}
          onClose={close}
        >
          {children}
        </MessageContextMenu>
      )}
      {open && selected?.file ? (
        <AttachmentActionsSource
          key={open.messageId}
          payload={selected.file}
          rumorId={selected.rumorId ?? null}
          onReady={setFileActions}
        />
      ) : null}
      {open && !open.lifted && actions ? (
        <MessageActionsSheet
          {...actions}
          catalogOpen={open.catalogOpen}
          onOpenCatalog={openCatalog}
          onClose={close}
        />
      ) : null}
      {details ? (
        <MessageDetails data={details} onClose={() => setDetailsId(null)} />
      ) : null}
    </>
  );
}
