import { searchEmojis } from "@linky-fit/linky-core/lib/emojiSearch";
import type { PrivateImageMessagePayload } from "@linky-fit/linky-core/lib/privateImageMessage";
import {
  QUICK_REACTION_EMOJIS,
  REACTION_EMOJI_GROUPS,
} from "@linky-fit/linky-core/lib/reactionEmojis";
import { useEmojiSearchIndex } from "@linky-fit/linky-core/react/messages/useEmojiSearchIndex";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  Divider,
  EmojiCatalog,
  EmojiPicker,
  ListRow,
  Sheet,
} from "@linky-fit/ui";
import { useEffect, useMemo } from "react";
import { useAttachmentActions } from "../files/useAttachmentActions";
import {
  messageActions,
  type AttachmentActions,
  type MessageActionsProps,
} from "./messageMenu";

/** A message's actions in a sheet, as the web's long press, context menu and hover button open them; it also holds the full emoji catalog. */
export function MessageActionsSheet({
  catalogOpen,
  onOpenCatalog,
  onClose,
  ...props
}: MessageActionsProps & {
  /** The full emoji catalog is open in place of the quick reactions. */
  readonly catalogOpen: boolean;
  readonly onOpenCatalog: () => void;
  readonly onClose: () => void;
}) {
  const { lang, t } = useTranslation();
  const { canReplyOrReact, onReact } = props;
  const actions = messageActions(t, props);
  const searchIndex = useEmojiSearchIndex(catalogOpen, lang);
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
        catalogOpen ? (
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
            more={{ label: t("chatMoreEmojis"), onPress: onOpenCatalog }}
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
            action.onPress();
            onClose();
          }}
        />
      ))}
    </Sheet>
  );
}

/** Renders nothing; reports a file message's save and share to `onReady` once its attachment is decrypted. */
export function AttachmentActionsSource({
  payload,
  rumorId,
  onReady,
}: {
  readonly payload: PrivateImageMessagePayload;
  readonly rumorId: string | null;
  readonly onReady: (actions: AttachmentActions | null) => void;
}) {
  const actions = useAttachmentActions(payload, rumorId);
  const latest = useLatest(actions);
  // The hook builds new handlers on every render; they change only when decryption completes.
  const ready = actions !== null;
  useEffect(() => {
    onReady(ready ? latest.current : null);
  }, [latest, onReady, ready]);
  return null;
}
