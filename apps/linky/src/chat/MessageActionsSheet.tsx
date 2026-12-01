import { searchEmojis } from "@linky-fit/linky-core/lib/emojiSearch";
import {
  QUICK_REACTION_EMOJIS,
  REACTION_EMOJI_GROUPS,
} from "@linky-fit/linky-core/lib/reactionEmojis";
import { useEmojiSearchIndex } from "@linky-fit/linky-core/react/messages/useEmojiSearchIndex";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  Divider,
  EmojiCatalog,
  EmojiPicker,
  ListRow,
  Sheet,
  type IconName,
} from "@linky-fit/ui";
import { useMemo, useState } from "react";
import type { PrivateImageMessagePayload } from "@linky-fit/linky-core/lib/privateImageMessage";
import { useAttachmentActions } from "../files/useAttachmentActions";

export interface MessageActionsSheetProps {
  readonly canCopy: boolean;
  readonly canDelete: boolean;
  readonly canEdit: boolean;
  readonly canReplyOrReact: boolean;
  readonly onClose: () => void;
  readonly onCopy: () => void;
  readonly onDelete: () => void;
  readonly onEdit: () => void;
  readonly onReact: (emoji: string) => void;
  readonly onReply: () => void;
  /** Saving and sharing a decrypted attachment, once it is decrypted. */
  readonly fileActions?:
    | {
        readonly canShare: boolean;
        readonly saveLabel: string;
        readonly onSave: () => void;
        readonly onShare: () => void;
      }
    | null
    | undefined;
}

interface MenuAction {
  readonly destructive?: boolean;
  readonly icon: IconName;
  readonly label: string;
  readonly run: () => void;
}

/** What a message allows, opened by a long press or the web's context menu: react, reply, edit, share and save an attachment, copy, delete. */
export function MessageActionsSheet({
  canCopy,
  canDelete,
  canEdit,
  canReplyOrReact,
  onClose,
  onCopy,
  onDelete,
  onEdit,
  onReact,
  onReply,
  fileActions,
}: MessageActionsSheetProps) {
  const { lang, t } = useTranslation();
  const [emojisExpanded, setEmojisExpanded] = useState(false);
  const searchIndex = useEmojiSearchIndex(emojisExpanded, lang);
  const groups = useMemo(
    () =>
      REACTION_EMOJI_GROUPS.map((group) => ({
        key: group.id,
        label: {
          smileysAndPeople: t("chatEmojiGroupSmileysAndPeople"),
          animalsAndNature: t("chatEmojiGroupAnimalsAndNature"),
          foodAndDrink: t("chatEmojiGroupFoodAndDrink"),
          activities: t("chatEmojiGroupActivities"),
          travelAndPlaces: t("chatEmojiGroupTravelAndPlaces"),
          objects: t("chatEmojiGroupObjects"),
          symbols: t("chatEmojiGroupSymbols"),
          flags: t("chatEmojiGroupFlags"),
        }[group.id],
        icon: group.icon,
        emojis: group.emojis,
      })),
    [t],
  );
  const react = (emoji: string) => {
    onReact(emoji);
    onClose();
  };
  const actions: MenuAction[] = [
    ...(canReplyOrReact
      ? [{ icon: "Reply" as const, label: t("chatReplyAction"), run: onReply }]
      : []),
    ...(canEdit
      ? [{ icon: "Pencil" as const, label: t("chatEditAction"), run: onEdit }]
      : []),
    ...(fileActions?.canShare
      ? [
          {
            icon: "Share2" as const,
            label: t("share"),
            run: fileActions.onShare,
          },
        ]
      : []),
    ...(fileActions
      ? [
          {
            icon: "Download" as const,
            label: fileActions.saveLabel,
            run: fileActions.onSave,
          },
        ]
      : []),
    ...(canCopy
      ? [{ icon: "Copy" as const, label: t("copy"), run: onCopy }]
      : []),
    ...(canDelete
      ? [
          {
            destructive: true,
            icon: "Trash2" as const,
            label: t("chatDeleteAction"),
            run: onDelete,
          },
        ]
      : []),
  ];
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("chatMessageActions")}
      hideTitle
    >
      {canReplyOrReact ? (
        emojisExpanded ? (
          <EmojiCatalog
            accessibilityLabel={t("chatReactAction")}
            groups={groups}
            search={{
              label: t("chatEmojiSearch"),
              clearLabel: t("chatEmojiSearchClear"),
              emptyLabel: t("chatEmojiSearchEmpty"),
              results: (query) =>
                searchIndex ? searchEmojis(searchIndex, query) : [],
            }}
            onSelect={react}
          />
        ) : (
          <EmojiPicker
            accessibilityLabel={t("chatReactAction")}
            emojis={QUICK_REACTION_EMOJIS}
            onSelect={react}
            more={{
              label: t("chatMoreEmojis"),
              onPress: () => setEmojisExpanded(true),
            }}
          />
        )
      ) : null}
      {canReplyOrReact && actions.length > 0 ? <Divider /> : null}
      {actions.map((action) => (
        <ListRow
          key={action.label}
          testID="message-action"
          destructive={action.destructive}
          icon={action.icon}
          title={action.label}
          chevron={false}
          onPress={() => {
            action.run();
            onClose();
          }}
        />
      ))}
    </Sheet>
  );
}

/** The actions of a message holding an attachment, which offer saving and sharing it once it is decrypted. */
export function AttachmentMessageActionsSheet({
  payload,
  rumorId,
  ...props
}: Omit<MessageActionsSheetProps, "fileActions"> & {
  readonly payload: PrivateImageMessagePayload;
  readonly rumorId: string | null;
}) {
  return (
    <MessageActionsSheet
      {...props}
      fileActions={useAttachmentActions(payload, rumorId)}
    />
  );
}
