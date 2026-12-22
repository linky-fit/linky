import type { Translate } from "@linky-fit/linky-core/i18n/index";
import { QUICK_REACTION_EMOJIS } from "@linky-fit/linky-core/lib/reactionEmojis";
import type {
  MessageContextMenuAction,
  MessageContextMenuContent,
} from "@linky-fit/ui";
import type { ReactNode } from "react";
import type { useAttachmentActions } from "../files/useAttachmentActions";

/** Saving and sharing a message's decrypted attachment. */
export type AttachmentActions = NonNullable<
  ReturnType<typeof useAttachmentActions>
>;

export interface MessageActionsProps {
  readonly canCopy: boolean;
  readonly canDelete: boolean;
  readonly canEdit: boolean;
  readonly canReplyOrReact: boolean;
  /** The emojis the user already reacted with. */
  readonly reactedWith: readonly string[];
  readonly onCopy: () => void;
  readonly onSafety?: () => void;
  readonly onDetails: () => void;
  readonly onDelete: () => void;
  readonly onEdit: () => void;
  readonly onReact: (emoji: string) => void;
  readonly onReply: () => void;
  /** Saving and sharing a file message's attachment, once it is decrypted. */
  readonly fileActions: AttachmentActions | null;
}

/** What a message allows besides reacting: reply, edit, share and save an attachment, copy, delete. */
export const messageActions = (
  t: Translate,
  props: MessageActionsProps,
): MessageContextMenuAction[] => {
  const { fileActions } = props;
  return [
    ...(props.canReplyOrReact
      ? [
          {
            icon: "Reply" as const,
            label: t("chatReplyAction"),
            immediate: true,
            onPress: props.onReply,
          },
        ]
      : []),
    ...(props.canEdit
      ? [
          {
            icon: "Pencil" as const,
            label: t("chatEditAction"),
            immediate: true,
            onPress: props.onEdit,
          },
        ]
      : []),
    ...(fileActions?.canShare
      ? [
          {
            icon: "Share2" as const,
            label: t("share"),
            onPress: fileActions.onShare,
          },
        ]
      : []),
    ...(fileActions
      ? [
          {
            icon: "Download" as const,
            label: fileActions.saveLabel,
            onPress: fileActions.onSave,
          },
        ]
      : []),
    ...(props.canCopy
      ? [{ icon: "Copy" as const, label: t("copy"), onPress: props.onCopy }]
      : []),
    {
      icon: "Info" as const,
      label: t("chatMessageDetails"),
      onPress: props.onDetails,
    },
    ...(props.onSafety
      ? [
          {
            icon: "ShieldAlert" as const,
            label: t("blockOrReport"),
            onPress: props.onSafety,
          },
        ]
      : []),
    ...(props.canDelete
      ? [
          {
            destructive: true,
            icon: "Trash2" as const,
            label: t("chatDeleteAction"),
            onPress: props.onDelete,
          },
        ]
      : []),
  ].map((action) => ({ ...action, testID: "message-action" }));
};

/** A long-pressed message's lifted menu: its quick reactions, with More handing over to the catalog sheet, and its actions. */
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
