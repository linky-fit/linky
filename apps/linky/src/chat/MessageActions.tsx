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
  MessageContextMenu,
  Sheet,
  duration,
  type MeasureMessageContextMenuAnchor,
  type MessageContextMenuAction,
  type MessageContextMenuAnchor,
} from "@linky-fit/ui";
import { BlurView } from "expo-blur";
import Animated, {
  useAnimatedProps,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useEffect, useMemo, type ReactNode } from "react";
import { StyleSheet } from "react-native";
import type { PrivateImageMessagePayload } from "@linky-fit/linky-core/lib/privateImageMessage";
import { useAttachmentActions } from "../files/useAttachmentActions";
import { selectionHaptic } from "../platform/haptics";
import { useResolvedColorMode } from "../useResolvedColorMode";

export interface MessageActionsProps {
  readonly canCopy: boolean;
  readonly canDelete: boolean;
  readonly canEdit: boolean;
  readonly canReplyOrReact: boolean;
  /** The emojis the user already reacted with. */
  readonly reactedWith: readonly string[];
  /** Where a long press found the message; the web's context menu gives none and opens a sheet. */
  readonly lifted: {
    readonly anchor: MessageContextMenuAnchor;
    readonly measureReturnAnchor?: MeasureMessageContextMenuAnchor | undefined;
    readonly outgoing: boolean;
    readonly preview: ReactNode;
  } | null;
  /** The full emoji catalog is open in place of the quick reactions. */
  readonly catalogOpen: boolean;
  readonly onOpenCatalog: () => void;
  /** The lifted copy covers the message, which can leave its own place. */
  readonly onLift?: (() => void) | undefined;
  /** The overlay is fading away for an immediate action, so the underlying message can reappear. */
  readonly onReleaseLift?: (() => void) | undefined;
  readonly onClose: () => void;
  readonly onCopy: () => void;
  readonly onDelete: () => void;
  readonly onEdit: () => void;
  readonly onReact: (emoji: string) => void;
  readonly onReply: () => void;
  /** Saving and sharing a decrypted attachment, once it is decrypted. */
  readonly fileActions?: ReturnType<typeof useAttachmentActions> | undefined;
}

/** What a message allows: react, reply, edit, share and save an attachment, copy, delete; a long press lifts the message with them, the web's context menu opens them in a sheet. */
export function MessageActions(props: MessageActionsProps) {
  const { t } = useTranslation();
  const {
    canReplyOrReact,
    fileActions,
    lifted,
    onLift,
    onReleaseLift,
    onClose,
  } = props;
  const actions: MessageContextMenuAction[] = [
    ...(canReplyOrReact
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

  if (lifted)
    return (
      <MessageContextMenu
        anchor={lifted.anchor}
        measureReturnAnchor={lifted.measureReturnAnchor}
        side={lifted.outgoing ? "end" : "start"}
        preview={lifted.preview}
        backdrop={renderBlur}
        closeLabel={t("close")}
        reactions={
          canReplyOrReact
            ? {
                label: t("chatReactAction"),
                emojis: QUICK_REACTION_EMOJIS,
                selected: props.reactedWith,
                onSelect: props.onReact,
                more: {
                  label: t("chatMoreEmojis"),
                  onPress: props.onOpenCatalog,
                },
              }
            : undefined
        }
        actions={actions}
        onLift={onLift}
        onReleaseLift={onReleaseLift}
        onHover={selectionHaptic}
        onClose={onClose}
      />
    );
  return <ActionsSheet {...props} actions={actions} />;
}

/** The actions of a message holding an attachment, which offer saving and sharing it once it is decrypted. */
export function AttachmentMessageActions({
  payload,
  rumorId,
  ...props
}: Omit<MessageActionsProps, "fileActions"> & {
  readonly payload: PrivateImageMessagePayload;
  readonly rumorId: string | null;
}) {
  return (
    <MessageActions
      {...props}
      fileActions={useAttachmentActions(payload, rumorId)}
    />
  );
}

const AnimatedBlurView = Animated.createAnimatedComponent(BlurView);
const BLUR_INTENSITY = 30;

const renderBlur = (shown: boolean) => <Blur shown={shown} />;

/** Blurs in by its intensity: iOS draws no blur under a view that is still fading in. */
function Blur({ shown }: { readonly shown: boolean }) {
  const intensity = useSharedValue(0);
  useEffect(() => {
    intensity.set(
      withTiming(shown ? BLUR_INTENSITY : 0, {
        duration: shown ? duration.base : duration.fast,
      }),
    );
  }, [intensity, shown]);
  const animatedProps = useAnimatedProps(() => ({
    intensity: intensity.get(),
  }));
  return (
    <AnimatedBlurView
      animatedProps={animatedProps}
      tint={useResolvedColorMode()}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    />
  );
}

/** The sheet the web's context menu opens, which also holds the full emoji catalog. */
function ActionsSheet({
  canReplyOrReact,
  actions,
  catalogOpen,
  onOpenCatalog,
  onClose,
  onReact,
}: MessageActionsProps & {
  readonly actions: readonly MessageContextMenuAction[];
}) {
  const { lang, t } = useTranslation();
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
