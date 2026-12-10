import type { SharedListing } from "@linky-fit/linkstr";
import type { Translate } from "@linky-fit/linky-core/i18n/index";
import type { MessageContactsGroupAssignment } from "@linky-fit/linky-core/react/contacts/useNpubMessageContacts";
import type { ChatMessageViewModel } from "@linky-fit/linky-core/lib/chatMessageViewModels";
import { continuesRun } from "@linky-fit/linky-core/lib/chatMessageViewModels";
import { isDeletedMessage } from "@linky-fit/linky-core/lib/deletedMessage";
import { parseIdentityChangeMessageContent } from "@linky-fit/linky-core/lib/identityChangeMessage";
import {
  extractMessageLinks,
  normalizeMessageLinkMatch,
} from "@linky-fit/linky-core/lib/messageLinks";
import type { CashuPaymentRequestMessageInfo } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import { isPrivatePdfPayload } from "@linky-fit/linky-core/lib/privateImageMessage";
import {
  cashuTokenStateKey,
  type CashuTokenMessageInfo,
} from "@linky-fit/linky-core/lib/tokenMessageInfo";
import { isStandaloneCashuTokenMessage } from "@linky-fit/linky-core/lib/tokenText";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import type { BankPaymentOfferInfo } from "@linky-fit/proxy-payment";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import {
  Amount,
  Divider,
  border,
  Button,
  Chip,
  DaySeparator,
  Icon,
  IconButton,
  MessageBubble,
  MessageLink,
  MessageTimeReserve,
  Pill,
  Row,
  Stack,
  Text,
  type MeasureMessageContextMenuAnchor,
  type MessageContextMenuAnchor,
} from "@linky-fit/ui";
import {
  memo,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from "react";
import { Platform, StyleSheet, View } from "react-native";
import { PrivateFileBubble } from "../files/PrivateFileBubble";
import { liftHaptic, replyArmHaptic } from "../platform/haptics";
import { PrivateImageBubble } from "../files/PrivateImageBubble";
import { SharedListingCard } from "../collaboration/SharedListingCard";
import { LinkPreviewCard } from "./LinkPreviewCard";
import { MessageContactsGroupPicker } from "./MessageContactsGroupPicker";
import { BankOfferCard } from "../proxy/BankOfferCard";
import {
  CashuTokenAmount,
  CashuTokenPill,
  ContactPill,
  type GetContactInfo,
  type GetMintIcon,
  type GetTokenInfo,
} from "./MessagePills";

const MESSAGE_NPUB_PATTERN =
  /^(?:nostr:)?npub1[023456789acdefghjklmnpqrstuvwxyz]+(?:@npub\.cash)?$/i;
const INLINE_ENTITY_PATTERN =
  /(?:nostr:)?npub1[023456789acdefghjklmnpqrstuvwxyz]+(?:@npub\.cash)?|cashu[0-9A-Za-z_-]+={0,2}|(?:https?:\/\/|www\.)[^\s<>"']+/gi;

const timeFormatters = new Map<string, Intl.DateTimeFormat>();
const formatTime = (locale: string, date: Date): string => {
  let formatter = timeFormatters.get(locale);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, {
      hour: "2-digit",
      minute: "2-digit",
    });
    timeFormatters.set(locale, formatter);
  }
  return formatter.format(date);
};

const dayKeyOf = (sec: number): string => {
  const date = new Date(sec * 1000);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
};

export interface ChatRowActions {
  /** `anchor` is where a long press found the message on screen; the web's menus give none. */
  onOpenActions: (
    message: LocalNostrMessage,
    anchor?: MessageContextMenuAnchor,
    measureReturnAnchor?: MeasureMessageContextMenuAnchor,
  ) => void;
  onReact: (message: LocalNostrMessage, emoji: string) => void;
  onReply: (message: LocalNostrMessage) => void;
  onSwipeStart?: (() => void) | undefined;
  onSwipeEnd?: (() => void) | undefined;
  onOpenNpubContact: (npub: string) => void;
  onAddNpubContacts: (npubs: ReadonlyArray<string>, messageId: string) => void;
  onCycleDisplayUnit: (() => void) | undefined;
  onMintIconError: (url: string) => void;
  onPayPaymentRequest: (
    message: LocalNostrMessage,
    request: CashuPaymentRequestMessageInfo,
  ) => void;
  onDeclinePaymentRequest: (message: LocalNostrMessage) => void;
  onOpenBankPaymentOffer: (
    message: LocalNostrMessage,
    offer: BankPaymentOfferInfo,
  ) => void;
  onSettleBankPaymentOffer: (message: LocalNostrMessage) => Promise<void>;
  onOpenSharedListing: (
    message: LocalNostrMessage,
    shared: SharedListing,
  ) => void;
}

export interface ChatMessageRowProps {
  readonly viewModel: ChatMessageViewModel;
  /** The first message the user had not read when the conversation opened. */
  readonly firstUnread: boolean;
  readonly locale: string;
  readonly t: Translate;
  readonly formatChatDayLabel: (ms: number) => string;
  readonly formatDisplayedAmountText: (amount: number) => string;
  readonly getCashuTokenMessageInfo: GetTokenInfo;
  readonly getMintIconUrl: GetMintIcon;
  readonly getNpubMessageContactInfo: GetContactInfo;
  /** Offers open their screen from a saved contact's conversation only. */
  readonly canOpenBankPaymentOfferDetails: boolean;
  /** The wallet is busy, so an offer cannot be settled now. */
  readonly settleBankPaymentOfferDisabled: boolean;
  /** The wallet is paying or otherwise busy, which a payment request's Pay button shows as loading. */
  readonly payPaymentRequestBusy: boolean;
  readonly actions: ChatRowActions;
  /** The group offer for the contacts this message just saved, null for every other message. */
  readonly contactsGroupAssignment: MessageContactsGroupAssignment | null;
  /** Whether the message has been on screen, after which its attachment and link preview load. */
  readonly shown: boolean;
  /** Its long-press menu shows it lifted, so it leaves its own place empty. */
  readonly lifted?: boolean | undefined;
  /** Drawn alone as that lifted copy: no day or unread line, no gestures. */
  readonly preview?: boolean | undefined;
}

/** One message of a conversation, with the day it starts and its reactions. */
export const ChatMessageRow = memo(function ChatMessageRow({
  viewModel,
  firstUnread,
  locale,
  t,
  formatChatDayLabel,
  formatDisplayedAmountText,
  getCashuTokenMessageInfo,
  getMintIconUrl,
  getNpubMessageContactInfo,
  canOpenBankPaymentOfferDetails,
  settleBankPaymentOfferDisabled,
  payPaymentRequestBusy,
  actions,
  contactsGroupAssignment,
  shown,
  lifted = false,
  preview = false,
}: ChatMessageRowProps) {
  const [hovered, setHovered] = useState(false);
  const bubble = useRef<ComponentRef<typeof View>>(null);
  const { message, previousMessage, nextMessage, sharedListing } = viewModel;
  const isOut = message.direction === "out";
  const isPending = isOut && (message.status ?? "sent") === "pending";
  const isDeleted = isDeletedMessage(message);
  // The Vite app's rule: the first link of a plain message, or of a shared listing's note.
  const previewUrl =
    isDeleted ||
    viewModel.paymentRequestInfo ||
    viewModel.bankPaymentOfferInfo ||
    viewModel.declineInfo ||
    viewModel.privateImageInfo ||
    isStandaloneCashuTokenMessage(message.content)
      ? null
      : (extractMessageLinks(sharedListing?.note ?? message.content)[0]?.url ??
        null);
  const createdAtSec = message.createdAtSec || 0;
  const showDaySeparator =
    !previousMessage ||
    dayKeyOf(previousMessage.createdAtSec || 0) !== dayKeyOf(createdAtSec);
  const joinsPrevious =
    !showDaySeparator && continuesRun(previousMessage, message);
  const joinsNext = continuesRun(message, nextMessage);
  const groupPosition = joinsPrevious
    ? joinsNext
      ? "middle"
      : "last"
    : joinsNext
      ? "first"
      : "single";
  const isIdentityChange =
    parseIdentityChangeMessageContent(message.content) !== null;
  const minuteKey = Math.floor(createdAtSec / 60);
  const nextMinuteKey = nextMessage
    ? Math.floor((nextMessage.createdAtSec || 0) / 60)
    : null;
  const showTime =
    !isIdentityChange && (!joinsNext || nextMinuteKey !== minuteKey);

  const content = sharedListing?.note ?? message.content;
  const unsavedNpubs = useMemo(() => {
    if (
      isOut ||
      isDeleted ||
      viewModel.paymentRequestInfo ||
      viewModel.declineInfo ||
      viewModel.bankPaymentOfferInfo ||
      viewModel.privateImageInfo
    )
      return [];
    const npubs = new Set<string>();
    for (const [text] of content.matchAll(INLINE_ENTITY_PATTERN)) {
      if (!MESSAGE_NPUB_PATTERN.test(text)) continue;
      const npub = normalizeNpubIdentifier(text);
      const contact = npub ? getNpubMessageContactInfo(npub) : null;
      if (contact && !contact.isSaved) npubs.add(contact.npub);
    }
    return [...npubs];
  }, [content, getNpubMessageContactInfo, isDeleted, isOut, viewModel]);

  const tokenPill = (
    info: CashuTokenMessageInfo,
    key: string | undefined,
    Component: typeof CashuTokenPill,
  ) => {
    const amountText = formatDisplayedAmountText(info.amount ?? 0);
    const stateKey = cashuTokenStateKey(info, isOut);
    const hint = info.isHiddenTestMint
      ? t("cashuTestMintHiddenHint")
      : (info.memo ?? (stateKey ? t(stateKey) : undefined));
    return (
      <Component
        key={key}
        mintIcon={getMintIconUrl(info.mintUrl)}
        label={amountText}
        accessibilityLabel={[
          amountText,
          info.mintDisplay,
          stateKey && t(stateKey),
        ]
          .filter(Boolean)
          .join(" · ")}
        hint={hint}
        tone={!info.isValid || info.isHiddenTestMint ? "neutral" : "accent"}
        onPress={actions.onCycleDisplayUnit}
        onMintIconError={actions.onMintIconError}
      />
    );
  };

  const inlineSegments = (
    textContent: string,
  ): { readonly segments: ReactNode[]; readonly hasInlinePill: boolean } => {
    const segments: ReactNode[] = [];
    let hasInlinePill = false;
    let cursor = 0;
    for (const match of textContent.matchAll(INLINE_ENTITY_PATTERN)) {
      const text = match[0];
      const start = match.index;
      if (start > cursor) segments.push(textContent.slice(cursor, start));
      const link = normalizeMessageLinkMatch(text);
      // A share link such as https://linky.fit/cashu/#<token> carries the token itself.
      const linkToken = link
        ? getCashuTokenMessageInfo(link.displayText)
        : null;
      const npub = MESSAGE_NPUB_PATTERN.test(text)
        ? normalizeNpubIdentifier(text)
        : null;
      if (link && linkToken) {
        hasInlinePill = true;
        segments.push(tokenPill(linkToken, `cashu-${start}`, CashuTokenPill));
        if (link.trailingText) segments.push(link.trailingText);
      } else if (link) {
        segments.push(
          <MessageLink key={`link-${start}`} href={link.url}>
            {link.displayText}
          </MessageLink>,
        );
        if (link.trailingText) segments.push(link.trailingText);
      } else if (npub) {
        const contact = getNpubMessageContactInfo(npub);
        if (contact) hasInlinePill = true;
        segments.push(
          contact ? (
            <ContactPill
              key={`npub-${start}`}
              info={contact}
              onOpen={actions.onOpenNpubContact}
              showAdd={!contact.isSaved}
            />
          ) : (
            text
          ),
        );
      } else {
        const token = getCashuTokenMessageInfo(text);
        if (token) hasInlinePill = true;
        segments.push(
          token ? tokenPill(token, `cashu-${start}`, CashuTokenPill) : text,
        );
      }
      cursor = start + text.length;
    }
    if (cursor < textContent.length) segments.push(textContent.slice(cursor));
    return { segments, hasInlinePill };
  };

  const timeText = showTime
    ? `${formatTime(locale, new Date(createdAtSec * 1000))}${message.isEdited ? ` · ${t("chatEdited")}` : ""}${isPending ? ` · ${t("chatPendingShort")}` : ""}`
    : "";
  const isTextLikeBody =
    !isDeleted &&
    !viewModel.bankPaymentOfferInfo &&
    !viewModel.paymentRequestInfo &&
    !viewModel.declineInfo &&
    !viewModel.privateImageInfo &&
    !sharedListing;
  const standalone =
    isTextLikeBody && isStandaloneCashuTokenMessage(message.content)
      ? getCashuTokenMessageInfo(message.content)
      : null;
  const isPlainTextBody = isTextLikeBody && !standalone;
  const hasTrailingBlock = Boolean(
    previewUrl ||
    unsavedNpubs.length > 1 ||
    contactsGroupAssignment?.messageId === message.id,
  );
  const plainTextParsed = isPlainTextBody
    ? inlineSegments(message.content)
    : null;
  const useTimeOverlay = Boolean(
    plainTextParsed &&
    !plainTextParsed.hasInlinePill &&
    !hasTrailingBlock &&
    (showTime || viewModel.isSeen),
  );
  const useTimeBelow = Boolean(
    viewModel.paymentRequestInfo ||
    viewModel.bankPaymentOfferInfo ||
    viewModel.privateImageInfo ||
    sharedListing ||
    hasTrailingBlock ||
    plainTextParsed?.hasInlinePill,
  );

  const inlineContent = (textContent: string): ReactNode => (
    <Text userSelect="text">{inlineSegments(textContent).segments}</Text>
  );

  const body = (): ReactNode => {
    if (isDeleted)
      return (
        <Row gap="$xs" alignItems="center">
          <Icon name="Trash2" size="sm" color="$colorMuted" />
          <Text color="$colorMuted" fontStyle="italic">
            {t("chatMessageDeleted")}
          </Text>
        </Row>
      );
    const offer = viewModel.bankPaymentOfferInfo;
    if (offer)
      return (
        <BankOfferCard
          info={offer}
          isOut={isOut}
          createdAtSec={createdAtSec}
          peerNotice={viewModel.bankPaymentOfferPeerNotice}
          canOpenDetails={canOpenBankPaymentOfferDetails}
          canSettle={viewModel.canSettleBankPaymentOffer}
          settleDisabled={settleBankPaymentOfferDisabled}
          formatDisplayedAmountText={formatDisplayedAmountText}
          t={t}
          onOpenDetails={() => actions.onOpenBankPaymentOffer(message, offer)}
          onSettle={() => actions.onSettleBankPaymentOffer(message)}
        />
      );
    const request = viewModel.paymentRequestInfo;
    if (request) {
      const status = viewModel.paymentRequestStatus ?? "requested";
      return (
        <Stack
          testID="chat-payment-request-card"
          data-status={status}
          gap="$sm"
          minWidth="$qr"
        >
          <Row justifyContent="space-between" gap="$sm">
            <Text eyebrow>{t("requestPaymentLabel")}</Text>
            {status === "requested" && !isOut ? null : (
              <Pill
                size="sm"
                label={
                  status === "paid"
                    ? t("paymentRequestStatusPaid")
                    : status === "declined"
                      ? t("paymentRequestStatusDeclined")
                      : t("paymentRequestStatusRequested")
                }
                tone={
                  status === "paid"
                    ? "accent"
                    : status === "declined"
                      ? "neutral"
                      : "info"
                }
              />
            )}
          </Row>
          {request.amount === null ? (
            <Text variant="caption" color="$colorMuted">
              {t("paymentRequestAnyAmount")}
            </Text>
          ) : (
            <Amount
              size="md"
              value={formatDisplayedAmountText(request.amount)}
            />
          )}
          {request.description ? (
            <Text variant="caption" color="$colorMuted">
              {request.description}
            </Text>
          ) : null}
          {message.isEdited && !isOut ? (
            <Text variant="caption" color="$colorMuted">
              {t("paymentRequestChanged")}
            </Text>
          ) : null}
          {viewModel.canActOnPaymentRequest ? (
            <Row gap="$sm">
              <Button
                flex={1}
                icon="HandCoins"
                loading={payPaymentRequestBusy}
                disabled={viewModel.payPaymentRequestDisabled}
                tooltip={
                  viewModel.payPaymentRequestDisabled && !payPaymentRequestBusy
                    ? t("payInsufficient")
                    : undefined
                }
                testID="chat-payment-request-pay"
                onPress={() => actions.onPayPaymentRequest(message, request)}
              >
                {t("pay")}
              </Button>
              <Button
                flex={1}
                icon="X"
                variant="secondary"
                onPress={() => actions.onDeclinePaymentRequest(message)}
              >
                {t("decline")}
              </Button>
            </Row>
          ) : null}
        </Stack>
      );
    }
    if (viewModel.declineInfo)
      return <Pill label={t("paymentRequestDeclinedMessage")} tone="neutral" />;
    const file = viewModel.privateImageInfo;
    if (file) {
      const rumorId = (message.rumorId ?? "").trim() || null;
      return isPrivatePdfPayload(file) ? (
        <PrivateFileBubble payload={file} rumorId={rumorId} shown={shown} />
      ) : (
        <PrivateImageBubble payload={file} rumorId={rumorId} shown={shown} />
      );
    }
    if (sharedListing)
      return (
        <Stack width="$qr" maxWidth="100%">
          <SharedListingCard
            shared={sharedListing.shared}
            onOpen={() =>
              actions.onOpenSharedListing(message, sharedListing.shared)
            }
          />
          {sharedListing.note ? (
            <>
              <Divider marginVertical="$xs" />
              {inlineContent(sharedListing.note)}
            </>
          ) : null}
        </Stack>
      );
    if (standalone) return tokenPill(standalone, undefined, CashuTokenAmount);
    const { segments } = plainTextParsed ?? inlineSegments(message.content);
    return (
      <Text
        userSelect="text"
        {...(Platform.OS !== "web" && useTimeOverlay
          ? { "aria-label": message.content }
          : {})}
      >
        {segments}
        {useTimeOverlay ? (
          <MessageTimeReserve label={timeText} withIcon={viewModel.isSeen} />
        ) : null}
      </Text>
    );
  };

  // An offer row is the offer's state, not a message to reply to or delete.
  const hasActions = !isDeleted && !viewModel.bankPaymentOfferInfo && !preview;
  const openLifted = () => {
    const node = bubble.current;
    if (Platform.OS === "web" || !node) return actions.onOpenActions(message);
    liftHaptic();
    // Measure at the current position right away so the menu lifts in parallel with keyboard dismissal, then re-measure on close so the preview returns where the message settled.
    const measureReturn: MeasureMessageContextMenuAnchor = (callback) => {
      const current = bubble.current;
      if (!current) return callback(null);
      current.measureInWindow((x, y, width, height) =>
        callback(width > 0 && height > 0 ? { x, y, width, height } : null),
      );
    };
    node.measureInWindow((x, y, width, height) =>
      actions.onOpenActions(message, { x, y, width, height }, measureReturn),
    );
  };
  const hoverProps =
    hasActions && Platform.OS === "web"
      ? {
          onMouseEnter: () => setHovered(true),
          onMouseLeave: () => setHovered(false),
          onContextMenu: (event: { preventDefault: () => void }) => {
            event.preventDefault();
            actions.onOpenActions(message);
          },
        }
      : {};

  return (
    <Stack>
      {showDaySeparator && !preview ? (
        <DaySeparator label={formatChatDayLabel(createdAtSec * 1000)} />
      ) : null}
      {firstUnread && !preview ? (
        <Row testID="chat-unread-divider" gap="$sm" alignItems="center">
          <Stack flex={1} height={border.hairline} backgroundColor="$accent" />
          <Text variant="caption" bold color="$accentText">
            {t("chatUnreadDivider")}
          </Text>
          <Stack flex={1} height={border.hairline} backgroundColor="$accent" />
        </Row>
      ) : null}
      {isIdentityChange ? (
        <DaySeparator label={t("chatIdentityChangedNotice")} />
      ) : (
        <View ref={bubble} style={lifted ? styles.lifted : undefined}>
          <MessageBubble
            testID="chat-bubble"
            data-testid="chat-message"
            data-direction={isOut ? "out" : "in"}
            data-seen={viewModel.isSeen ? "true" : undefined}
            data-pending={isPending ? "true" : undefined}
            data-message-id={message.id || undefined}
            data-rumor-id={message.rumorId ?? undefined}
            data-deleted={isDeleted ? "true" : undefined}
            direction={isOut ? "outgoing" : "incoming"}
            groupPosition={groupPosition}
            pending={isPending}
            timeBelow={useTimeBelow}
            timeOverlay={useTimeOverlay}
            onLongPress={hasActions ? openLifted : undefined}
            onSwipeReply={
              hasActions && viewModel.canReplyOrReact
                ? () => actions.onReply(message)
                : undefined
            }
            onSwipeArm={
              hasActions && viewModel.canReplyOrReact
                ? replyArmHaptic
                : undefined
            }
            onSwipeStart={
              hasActions && viewModel.canReplyOrReact
                ? actions.onSwipeStart
                : undefined
            }
            onSwipeEnd={
              hasActions && viewModel.canReplyOrReact
                ? actions.onSwipeEnd
                : undefined
            }
            {...hoverProps}
            accessory={
              !hasActions || Platform.OS !== "web" ? null : (
                <Stack opacity={hovered ? 1 : 0}>
                  <IconButton
                    icon="Ellipsis"
                    size="sm"
                    accessibilityLabel={t("chatMessageActions")}
                    onPress={() => actions.onOpenActions(message)}
                  />
                </Stack>
              )
            }
            time={
              showTime || viewModel.isSeen ? (
                <Row gap="$xxs" flexShrink={0}>
                  {showTime ? (
                    <Text
                      variant="caption"
                      color={isPending ? "$warningText" : "$colorMuted"}
                    >
                      {timeText}
                    </Text>
                  ) : null}
                  {viewModel.isSeen ? (
                    <Stack role="img" aria-label={t("chatSeenShort")}>
                      <Icon name="CheckCheck" size="sm" color="$colorMuted" />
                    </Stack>
                  ) : null}
                </Row>
              ) : undefined
            }
            footer={
              viewModel.reactions.length > 0 && !isDeleted ? (
                <Row testID="message-reactions" gap="$xs" flexWrap="wrap">
                  {viewModel.reactions.map((reaction) => (
                    <Chip
                      key={reaction.emoji}
                      label={
                        reaction.count > 1
                          ? `${reaction.emoji} ${reaction.count}`
                          : reaction.emoji
                      }
                      selected={reaction.reactedByMe}
                      onPress={() => actions.onReact(message, reaction.emoji)}
                    />
                  ))}
                </Row>
              ) : null
            }
          >
            {viewModel.replyQuoteText && !isDeleted ? (
              <Stack
                testID="chat-reply-quote"
                borderLeftWidth={border.emphasis}
                borderColor="$info"
                paddingLeft="$sm"
              >
                <Text variant="caption" color="$colorSubtle" numberOfLines={2}>
                  {viewModel.replyQuoteText}
                </Text>
              </Stack>
            ) : null}
            {body()}
            {unsavedNpubs.length > 1 ? (
              <Button
                size="sm"
                variant="accent"
                icon="Plus"
                alignSelf="flex-start"
                testID="chat-add-all-contacts"
                onPress={() =>
                  actions.onAddNpubContacts(unsavedNpubs, message.id)
                }
              >
                {t("addAllContacts")}
              </Button>
            ) : contactsGroupAssignment?.messageId === message.id ? (
              <MessageContactsGroupPicker
                assignment={contactsGroupAssignment}
                t={t}
              />
            ) : null}
            {previewUrl ? (
              <LinkPreviewCard
                key={previewUrl}
                url={previewUrl}
                shown={shown}
              />
            ) : null}
          </MessageBubble>
        </View>
      )}
    </Stack>
  );
});

const styles = StyleSheet.create({ lifted: { opacity: 0 } });
