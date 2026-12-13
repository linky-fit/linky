import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import type { ChatReactionChip } from "@linky-fit/linky-core/types/appTypes";
import {
  border,
  Chip,
  IconButton,
  MessageBubble,
  type MessageBubbleProps,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useState } from "react";
import { Platform } from "react-native";
import { replyArmHaptic } from "../platform/haptics";

export function ChatBubble({
  messageId,
  actionsLabel,
  onOpen,
  onReply,
  onReact,
  reactions,
  quote,
  children,
  ...props
}: MessageBubbleProps & {
  messageId: string;
  actionsLabel: string;
  onOpen: ((lifted: boolean) => void) | undefined;
  onReply: (() => void) | undefined;
  onReact: ((emoji: string) => void) | undefined;
  reactions: readonly ChatReactionChip[];
  quote: string | null;
}) {
  const [hovered, setHovered] = useState(false);
  const hoverProps =
    onOpen && Platform.OS === "web"
      ? {
          onMouseEnter: () => setHovered(true),
          onMouseLeave: () => setHovered(false),
          onContextMenu: (event: { preventDefault: () => void }) => {
            event.preventDefault();
            onOpen(false);
          },
        }
      : {};

  return (
    <MessageBubble
      {...props}
      liftKey={onOpen ? messageId : undefined}
      onLongPress={onOpen ? () => onOpen(Platform.OS !== "web") : undefined}
      onSwipeReply={onReply}
      onSwipeArm={onReply ? replyArmHaptic : undefined}
      {...hoverProps}
      accessory={
        !onOpen || Platform.OS !== "web" ? null : (
          <Stack opacity={hovered ? 1 : 0}>
            <IconButton
              icon="Ellipsis"
              size="sm"
              accessibilityLabel={actionsLabel}
              onPress={() => onOpen(false)}
            />
          </Stack>
        )
      }
      footer={
        reactions.length > 0 ? (
          <Row testID="message-reactions" gap="$xs" flexWrap="wrap">
            {reactions.map((reaction) => (
              <Chip
                key={reaction.emoji}
                label={
                  reaction.count > 1
                    ? `${reaction.emoji} ${reaction.count}`
                    : reaction.emoji
                }
                selected={reaction.reactedByMe}
                disabled={!onReact}
                onPress={() => onReact?.(reaction.emoji)}
              />
            ))}
          </Row>
        ) : null
      }
    >
      {quote ? (
        <>
          <Stack
            testID="chat-reply-quote"
            borderLeftWidth={border.emphasis}
            borderColor="$info"
            paddingLeft="$sm"
          >
            <Text variant="caption" color="$colorSubtle" numberOfLines={2}>
              {quote}
            </Text>
          </Stack>

          {children}
        </>
      ) : (
        children
      )}
    </MessageBubble>
  );
}

export function UnreadDivider() {
  const { t } = useTranslation();
  return (
    <Row testID="chat-unread-divider" gap="$sm" alignItems="center">
      <Stack flex={1} height={border.hairline} backgroundColor="$accent" />
      <Text variant="caption" bold color="$accentText">
        {t("chatUnreadDivider")}
      </Text>
      <Stack flex={1} height={border.hairline} backgroundColor="$accent" />
    </Row>
  );
}
