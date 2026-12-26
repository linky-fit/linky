import { SafetyButton } from "../contacts/Moderation";
import {
  type ChatGroupPosition,
  formatChatTime,
  parseInlineEntities,
} from "@linky-fit/linky-core/lib/chatMessageLayout";
import type { GroupText } from "@linky-fit/linky-core/react/messages/useGroupConversations";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { normalizeLocale } from "@linky-fit/linky-core/utils/formatting";
import {
  parseSharedListingMessage,
  type Pubkey,
  type RumorId,
  type SharedListing,
} from "@linky-fit/linkstr";
import {
  Avatar,
  DaySeparator,
  Divider,
  MessageLink,
  MessageTimeReserve,
  Pressable,
  Row,
  Stack,
  Text,
  VirtualListHighlight,
} from "@linky-fit/ui";
import { memo } from "react";
import { Platform } from "react-native";
import { SharedListingCard } from "../collaboration/SharedListingCard";
import { PrivateAttachment } from "./ChatAttachments";
import { ChatBubble, UnreadDivider } from "./ChatBubble";
import type { MessageIdSet } from "./conversationStores";
import { groupMessageBody, groupRenameText } from "./groupMessageText";
import { ContactPill, type GetContactInfo } from "./MessagePills";

export interface GroupRowActions {
  /** `lifted` after a native long press, whose finger goes on to steer the lifted menu; the web's menus open a sheet. */
  readonly onOpenActions: (message: GroupText, lifted: boolean) => void;
  readonly onReact: (message: GroupText, emoji: string) => void;
  readonly onReply: (message: GroupText) => void;
  readonly onShowMessage: (id: RumorId) => void;
  readonly onOpenNpubContact: (npub: string) => void;
  readonly onOpenSender: (sender: Pubkey) => void;
  readonly onOpenSharedListing: (shared: SharedListing) => void;
}

interface GroupMessageRowProps {
  readonly message: GroupText;
  /** Set on the first message of a day. "Today" goes out of date, so the row cannot keep the label itself. */
  readonly dayLabel: string | null;
  readonly groupPosition: ChatGroupPosition;
  readonly showTime: boolean;
  /** The first message the user had not read when the conversation opened. */
  readonly firstUnread: boolean;
  /** Null for the user's own message. */
  readonly senderName: string | null;
  readonly senderUri: string | undefined;
  readonly canOpenSender: boolean;
  readonly quote: string | null;
  /** The quoted message, unless this device does not hold it. */
  readonly quotedId: RumorId | undefined;
  readonly isSeen: boolean;
  /** A blocked participant leaves the group read-only. */
  readonly blocked: boolean;
  readonly getNpubMessageContactInfo: GetContactInfo;
  readonly actions: GroupRowActions;
  /** The messages that have been on screen, after which their attachment loads. */
  readonly shownIds: MessageIdSet;
  /** Drawn alone as the lifted copy of a long-pressed message: no day or unread line, no gestures. */
  readonly preview: boolean;
}

/** One message of a group conversation, with the day it starts, its sender and its reactions. */
export const GroupMessageRow = memo(function GroupMessageRow({
  message,
  dayLabel,
  groupPosition,
  showTime,
  firstUnread,
  senderName,
  senderUri,
  canOpenSender,
  quote,
  quotedId,
  isSeen,
  blocked,
  getNpubMessageContactInfo,
  actions,
  shownIds,
  preview,
}: GroupMessageRowProps) {
  const { t, lang } = useTranslation();
  if (message.renamedTo !== null && !message.deleted && !preview)
    return (
      <Stack gap="$none">
        {dayLabel === null ? null : <DaySeparator label={dayLabel} />}
        {firstUnread ? <UnreadDivider /> : null}
        <Row alignItems="center" justifyContent="center">
          <Text
            flexShrink={1}
            testID="group-renamed"
            variant="caption"
            color="$colorMuted"
            textAlign="center"
            paddingVertical="$sm"
          >
            {groupRenameText(
              message.renamedTo,
              senderName ?? t("nearbyYou"),
              t,
            )}
          </Text>
          {senderName === null ? null : (
            <SafetyButton compact peer={message.from} />
          )}
        </Row>
      </Stack>
    );
  const first = groupPosition === "first" || groupPosition === "single";
  const last = groupPosition === "last" || groupPosition === "single";
  const time =
    showTime || message.edited
      ? formatChatTime(normalizeLocale(lang), message.sentAt) +
        (message.edited ? ` · ${t("chatEdited")}` : "")
      : "";
  const enabled = !preview && !message.deleted;
  const shared =
    message.deleted || message.image
      ? null
      : parseSharedListingMessage(message.text);
  const entities = parseInlineEntities(shared ? shared.note : message.text).map(
    (entity) => ({
      entity,
      contact:
        entity.kind === "npub" ? getNpubMessageContactInfo(entity.npub) : null,
    }),
  );
  const hasPill = entities.some(({ contact }) => contact !== null);
  const segments = entities.map(({ entity, contact }) =>
    entity.kind === "link" ? (
      [
        <MessageLink key={entity.start} href={entity.url}>
          {entity.displayText}
        </MessageLink>,
        entity.trailingText,
      ]
    ) : entity.kind === "npub" && contact ? (
      <ContactPill
        key={entity.start}
        info={contact}
        onOpen={actions.onOpenNpubContact}
        showAdd={!contact.isSaved}
      />
    ) : (
      entity.text
    ),
  );
  const plain = !quote && !message.deleted && !message.image && !shared;
  const bubble = (
    <ChatBubble
      messageId={message.messageId}
      testID="chat-bubble"
      direction={senderName === null ? "outgoing" : "incoming"}
      groupPosition={groupPosition}
      time={time}
      plain={plain && !hasPill}
      textLabel={groupMessageBody(message, t)}
      timeBelow={!!shared || hasPill}
      seenLabel={isSeen ? t("chatSeenShort") : undefined}
      timeOverlay={
        !!quote && (!!time || isSeen) && !message.image && !shared && !hasPill
      }
      actionsLabel={t("chatMessageActions")}
      onOpen={
        enabled ? (lifted) => actions.onOpenActions(message, lifted) : undefined
      }
      onReply={enabled && !blocked ? () => actions.onReply(message) : undefined}
      reactions={message.reactions}
      onReact={
        enabled && !blocked
          ? (emoji) => actions.onReact(message, emoji)
          : undefined
      }
      quote={quote}
      onQuotePress={
        quotedId && !preview ? () => actions.onShowMessage(quotedId) : undefined
      }
    >
      {message.deleted ? (
        <Text color="$colorMuted" fontStyle="italic">
          {t("chatMessageDeleted")}
        </Text>
      ) : message.image ? (
        <PrivateAttachment
          payload={message.image}
          messageId={message.messageId}
          rumorId={message.messageId}
          shownIds={shownIds}
        />
      ) : shared ? (
        <Stack width="$qr" maxWidth="100%">
          <SharedListingCard
            shared={shared.shared}
            onOpen={() => actions.onOpenSharedListing(shared.shared)}
          />
          {shared.note ? (
            <>
              <Divider marginVertical="$xs" />
              <Text userSelect="text">{segments}</Text>
            </>
          ) : null}
        </Stack>
      ) : quote && !hasPill ? (
        <Text
          userSelect="text"
          {...(Platform.OS !== "web" && (time || isSeen)
            ? { "aria-label": message.text }
            : {})}
        >
          {segments}
          {time || isSeen ? (
            <MessageTimeReserve label={time} withIcon={isSeen} />
          ) : null}
        </Text>
      ) : hasPill ? (
        <Text userSelect="text">{segments}</Text>
      ) : (
        segments
      )}
    </ChatBubble>
  );
  if (preview) return bubble;
  return (
    <Stack gap="$none">
      {dayLabel === null ? null : <DaySeparator label={dayLabel} />}
      {firstUnread ? <UnreadDivider /> : null}
      <VirtualListHighlight>
        {senderName === null ? (
          bubble
        ) : (
          <Row gap="$xs" alignItems="flex-end">
            <Stack width="$controlSm" gap="$none">
              {last ? (
                <Pressable
                  testID="group-sender-avatar"
                  aria-label={t("groupOpenChat").replace(
                    "{name}",
                    () => senderName,
                  )}
                  disabled={!canOpenSender}
                  onPress={() => actions.onOpenSender(message.from)}
                >
                  <Avatar size="sm" name={senderName} uri={senderUri} />
                </Pressable>
              ) : null}
            </Stack>
            <Stack flex={1} gap="$none" minWidth={0}>
              {first ? (
                <Pressable
                  alignSelf="flex-start"
                  maxWidth="100%"
                  testID="group-sender-name"
                  disabled={!canOpenSender}
                  onPress={() => actions.onOpenSender(message.from)}
                >
                  <Text
                    variant="caption"
                    bold
                    color="$colorSubtle"
                    numberOfLines={1}
                    paddingTop="$sm"
                  >
                    {senderName}
                  </Text>
                </Pressable>
              ) : null}
              {bubble}
            </Stack>
          </Row>
        )}
      </VirtualListHighlight>
    </Stack>
  );
});
