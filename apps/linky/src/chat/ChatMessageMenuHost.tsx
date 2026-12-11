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
import { Keyboard } from "react-native";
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
): MessageActionsProps => {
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
  viewModels,
  commands,
  renderPreview,
  children,
}: {
  readonly ref: Ref<ChatMessageMenuHandle>;
  readonly lift: MessageLift;
  /** The conversation's messages: an open menu follows its message and goes away with it. */
  readonly viewModels: ReadonlyArray<ChatMessageViewModel>;
  readonly commands: RefObject<ChatCommands | null>;
  readonly renderPreview: (viewModel: ChatMessageViewModel) => ReactElement;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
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
  useFocusEffect(useCallback(() => close, [close]));

  const found = open
    ? viewModels.find(({ message }) => message.id === open.messageId)
    : undefined;
  const viewModel =
    found && !isDeletedMessage(found.message) ? found : undefined;
  const actions =
    viewModel && messageActionsOf(viewModel, commands, fileActions);
  const file = viewModel?.privateImageInfo;
  return (
    <>
      <MessageContextMenu
        lift={lift}
        menu={
          open?.lifted && viewModel && actions
            ? liftedMessageMenu(t, actions, {
                liftKey: viewModel.message.id,
                outgoing: viewModel.message.direction === "out",
                preview: renderPreview(viewModel),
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
      {viewModel && file ? (
        <AttachmentActionsSource
          key={viewModel.message.id}
          payload={file}
          rumorId={(viewModel.message.rumorId ?? "").trim() || null}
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
    </>
  );
}
