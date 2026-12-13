import type { SharedListing } from "@linky-fit/linkstr";
import type { I18nKey, Translate } from "@linky-fit/linky-core/i18n/index";
import type {
  ChatMessageViewModel,
  InlineEntity,
} from "@linky-fit/linky-core/lib/chatMessageViewModels";
import { isDeletedMessage } from "@linky-fit/linky-core/lib/deletedMessage";
import {
  getCachedPreview,
  loadLinkPreview,
  type LinkPreview as LinkPreviewData,
} from "@linky-fit/linky-core/lib/linkPreview";
import type { CashuPaymentRequestMessageInfo } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import {
  isPrivatePdfPayload,
  type PrivateImageMessagePayload,
} from "@linky-fit/linky-core/lib/privateImageMessage";
import {
  cashuTokenStateKey,
  type CashuTokenMessageInfo,
} from "@linky-fit/linky-core/lib/tokenMessageInfo";
import type { MessageContactsGroupAssignment } from "@linky-fit/linky-core/react/contacts/useNpubMessageContacts";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import type { BankPaymentOfferInfo } from "@linky-fit/proxy-payment";
import {
  Amount,
  border,
  Button,
  Chip,
  DaySeparator,
  Divider,
  Icon,
  IconButton,
  LinkPreview,
  MessageBubble,
  MessageLink,
  MessageTimeReserve,
  Pill,
  Row,
  space,
  Stack,
  Text,
  TextField,
} from "@linky-fit/ui";
import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { SharedListingCard } from "../collaboration/SharedListingCard";
import { PrivateFileBubble } from "../files/PrivateFileBubble";
import { PrivateImageBubble } from "../files/PrivateImageBubble";
import { appApiOrigin } from "../platform/config";
import { replyArmHaptic } from "../platform/haptics";
import { BankOfferCard } from "../proxy/BankOfferCard";
import {
  CashuTokenAmount,
  CashuTokenPill,
  ContactPill,
  type GetContactInfo,
  type GetMintIcon,
  type GetTokenInfo,
} from "./MessagePills";
import { useMessageIdIn, type MessageIdSet } from "./useChatActions";

export interface ChatRowActions {
  onOpenActions: (message: LocalNostrMessage, lifted: boolean) => void;
  onReact: (message: LocalNostrMessage, emoji: string) => void;
  onReply: (message: LocalNostrMessage) => void;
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
  readonly firstUnread: boolean;
  readonly t: Translate;
  readonly formatDisplayedAmountText: (amount: number) => string;
  readonly getCashuTokenMessageInfo: GetTokenInfo;
  readonly getMintIconUrl: GetMintIcon;
  readonly getNpubMessageContactInfo: GetContactInfo;
  readonly canOpenBankPaymentOfferDetails: boolean;
  readonly settleBankPaymentOfferDisabled: boolean;
  readonly payPaymentRequestBusy: boolean;
  readonly actions: ChatRowActions;
  readonly contactsGroupAssignment: MessageContactsGroupAssignment | null;
  readonly shownIds: MessageIdSet;
  readonly preview?: boolean | undefined;
}

const REQUEST_STATUS: Record<
  string,
  { label: I18nKey; tone: "accent" | "neutral" | "info" }
> = {
  paid: { label: "paymentRequestStatusPaid", tone: "accent" },
  declined: { label: "paymentRequestStatusDeclined", tone: "neutral" },
  requested: { label: "paymentRequestStatusRequested", tone: "info" },
};

export const ChatMessageRow = memo(function ChatMessageRow({
  viewModel,
  firstUnread,
  t,
  formatDisplayedAmountText,
  getCashuTokenMessageInfo,
  getMintIconUrl,
  getNpubMessageContactInfo,
  canOpenBankPaymentOfferDetails,
  settleBankPaymentOfferDisabled,
  payPaymentRequestBusy,
  actions,
  contactsGroupAssignment,
  shownIds,
  preview = false,
}: ChatMessageRowProps) {
  const [hovered, setHovered] = useState(false);
  const {
    message,
    sharedListing,
    linkPreviewUrl: previewUrl,
    daySeparatorLabel,
    groupPosition,
    isIdentityChange,
    showTime,
    timeText,
  } = viewModel;
  const isOut = message.direction === "out";
  const isPending = isOut && (message.status ?? "sent") === "pending";
  const isDeleted = isDeletedMessage(message);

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
    for (const e of viewModel.inlineEntities) {
      if (e.kind !== "npub") continue;
      const contact = getNpubMessageContactInfo(e.npub);
      if (contact && !contact.isSaved) npubs.add(contact.npub);
    }
    return [...npubs];
  }, [getNpubMessageContactInfo, isDeleted, isOut, viewModel]);

  const tokenPill = (
    info: CashuTokenMessageInfo,
    key: string | undefined,
    Component: typeof CashuTokenPill,
  ) => {
    const amountText = formatDisplayedAmountText(info.amount ?? 0);
    const stateKey = cashuTokenStateKey(info, isOut);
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
        hint={
          info.isHiddenTestMint
            ? t("cashuTestMintHiddenHint")
            : (info.memo ?? (stateKey ? t(stateKey) : undefined))
        }
        tone={!info.isValid || info.isHiddenTestMint ? "neutral" : "accent"}
        onPress={actions.onCycleDisplayUnit}
        onMintIconError={actions.onMintIconError}
      />
    );
  };

  const inlineSegments = (entities: readonly InlineEntity[]) => {
    const segments: ReactNode[] = [];
    let hasInlinePill = false;
    for (const e of entities) {
      if (e.kind === "text") {
        segments.push(e.text);
      } else if (e.kind === "link") {
        const linkToken = getCashuTokenMessageInfo(e.displayText);
        if (linkToken) {
          hasInlinePill = true;
          segments.push(
            tokenPill(linkToken, `cashu-${e.start}`, CashuTokenPill),
          );
        } else {
          segments.push(
            <MessageLink key={`link-${e.start}`} href={e.url}>
              {e.displayText}
            </MessageLink>,
          );
        }
        if (e.trailingText) segments.push(e.trailingText);
      } else if (e.kind === "npub") {
        const contact = getNpubMessageContactInfo(e.npub);
        if (contact) hasInlinePill = true;
        segments.push(
          contact ? (
            <ContactPill
              key={`npub-${e.start}`}
              info={contact}
              onOpen={actions.onOpenNpubContact}
              showAdd={!contact.isSaved}
            />
          ) : (
            e.text
          ),
        );
      } else {
        const token = getCashuTokenMessageInfo(e.text);
        if (token) hasInlinePill = true;
        segments.push(
          token ? tokenPill(token, `cashu-${e.start}`, CashuTokenPill) : e.text,
        );
      }
    }
    return { segments, hasInlinePill };
  };

  const isTextLike =
    !isDeleted &&
    !viewModel.bankPaymentOfferInfo &&
    !viewModel.paymentRequestInfo &&
    !viewModel.declineInfo &&
    !viewModel.privateImageInfo &&
    !sharedListing;
  const standalone =
    isTextLike && viewModel.isStandaloneCashuToken
      ? getCashuTokenMessageInfo(message.content)
      : null;
  const hasTrailingBlock = Boolean(
    previewUrl ||
    unsavedNpubs.length > 1 ||
    contactsGroupAssignment?.messageId === message.id,
  );
  const plainTextParsed =
    isTextLike && !standalone ? inlineSegments(viewModel.inlineEntities) : null;
  const plainText =
    plainTextParsed && !plainTextParsed.hasInlinePill && !hasTrailingBlock
      ? plainTextParsed
      : null;
  const plainSegments =
    plainText && !viewModel.replyQuoteText ? plainText.segments : null;
  const useTimeOverlay =
    plainText !== null &&
    Boolean(viewModel.replyQuoteText) &&
    (showTime || viewModel.isSeen);
  const useTimeBelow = Boolean(
    viewModel.paymentRequestInfo ||
    viewModel.bankPaymentOfferInfo ||
    viewModel.privateImageInfo ||
    sharedListing ||
    hasTrailingBlock ||
    plainTextParsed?.hasInlinePill,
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
    if (viewModel.bankPaymentOfferInfo) {
      const offer = viewModel.bankPaymentOfferInfo;
      return (
        <BankOfferCard
          info={offer}
          isOut={isOut}
          createdAtSec={message.createdAtSec || 0}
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
    }
    if (viewModel.paymentRequestInfo) {
      const req = viewModel.paymentRequestInfo;
      const status = viewModel.paymentRequestStatus ?? "requested";
      const badge = REQUEST_STATUS[status] ?? REQUEST_STATUS.requested;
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
              <Pill size="sm" label={t(badge.label)} tone={badge.tone} />
            )}
          </Row>
          {req.amount === null ? (
            <Text variant="caption" color="$colorMuted">
              {t("paymentRequestAnyAmount")}
            </Text>
          ) : (
            <Amount size="md" value={formatDisplayedAmountText(req.amount)} />
          )}
          {req.description ? (
            <Text variant="caption" color="$colorMuted">
              {req.description}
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
                onPress={() => actions.onPayPaymentRequest(message, req)}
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
    if (viewModel.privateImageInfo)
      return (
        <PrivateAttachment
          payload={viewModel.privateImageInfo}
          message={message}
          shownIds={shownIds}
        />
      );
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
              <Text userSelect="text">
                {inlineSegments(viewModel.inlineEntities).segments}
              </Text>
            </>
          ) : null}
        </Stack>
      );
    if (standalone) return tokenPill(standalone, undefined, CashuTokenAmount);
    const { segments } =
      plainTextParsed ?? inlineSegments(viewModel.inlineEntities);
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

  const hasActions = !isDeleted && !viewModel.bankPaymentOfferInfo && !preview;
  const hoverProps =
    hasActions && Platform.OS === "web"
      ? {
          onMouseEnter: () => setHovered(true),
          onMouseLeave: () => setHovered(false),
          onContextMenu: (e: { preventDefault: () => void }) => {
            e.preventDefault();
            actions.onOpenActions(message, false);
          },
        }
      : {};

  return (
    <View style={styles.row}>
      {daySeparatorLabel !== null && !preview ? (
        <DaySeparator label={daySeparatorLabel} />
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
          plain={plainSegments !== null}
          textLabel={plainSegments === null ? undefined : message.content}
          time={timeText}
          timeTone={isPending ? "warning" : "muted"}
          seenLabel={viewModel.isSeen ? t("chatSeenShort") : undefined}
          timeBelow={useTimeBelow}
          timeOverlay={useTimeOverlay}
          liftKey={hasActions ? message.id : undefined}
          onLongPress={
            hasActions
              ? () => actions.onOpenActions(message, Platform.OS !== "web")
              : undefined
          }
          onSwipeReply={
            hasActions && viewModel.canReplyOrReact
              ? () => actions.onReply(message)
              : undefined
          }
          onSwipeArm={
            hasActions && viewModel.canReplyOrReact ? replyArmHaptic : undefined
          }
          {...hoverProps}
          accessory={
            !hasActions || Platform.OS !== "web" ? null : (
              <Stack opacity={hovered ? 1 : 0}>
                <IconButton
                  icon="Ellipsis"
                  size="sm"
                  accessibilityLabel={t("chatMessageActions")}
                  onPress={() => actions.onOpenActions(message, false)}
                />
              </Stack>
            )
          }
          footer={
            viewModel.reactions.length > 0 && !isDeleted ? (
              <Row testID="message-reactions" gap="$xs" flexWrap="wrap">
                {viewModel.reactions.map((r) => (
                  <Chip
                    key={r.emoji}
                    label={r.count > 1 ? `${r.emoji} ${r.count}` : r.emoji}
                    selected={r.reactedByMe}
                    onPress={() => actions.onReact(message, r.emoji)}
                  />
                ))}
              </Row>
            ) : null
          }
        >
          {plainSegments ?? (
            <>
              {viewModel.replyQuoteText && !isDeleted ? (
                <Stack
                  testID="chat-reply-quote"
                  borderLeftWidth={border.emphasis}
                  borderColor="$info"
                  paddingLeft="$sm"
                >
                  <Text
                    variant="caption"
                    color="$colorSubtle"
                    numberOfLines={2}
                  >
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
                  messageId={message.id}
                  shownIds={shownIds}
                />
              ) : null}
            </>
          )}
        </MessageBubble>
      )}
    </View>
  );
});

function PrivateAttachment({
  payload,
  message,
  shownIds,
}: {
  readonly payload: PrivateImageMessagePayload;
  readonly message: LocalNostrMessage;
  readonly shownIds: MessageIdSet;
}) {
  const shown = useMessageIdIn(shownIds, message.id);
  const rumorId = (message.rumorId ?? "").trim() || null;
  return isPrivatePdfPayload(payload) ? (
    <PrivateFileBubble payload={payload} rumorId={rumorId} shown={shown} />
  ) : (
    <PrivateImageBubble payload={payload} rumorId={rumorId} shown={shown} />
  );
}

function LinkPreviewCard({
  url,
  messageId,
  shownIds,
}: {
  readonly url: string;
  readonly messageId: string;
  readonly shownIds: MessageIdSet;
}) {
  const shown = useMessageIdIn(shownIds, messageId);
  const [preview, setPreview] = useState<LinkPreviewData | null>(
    () => getCachedPreview(url) ?? null,
  );
  const load = shown || getCachedPreview(url) !== undefined;
  useEffect(() => {
    if (!load) return;
    let active = true;
    void loadLinkPreview(url, appApiOrigin).then((next) => {
      if (active) setPreview(next);
    });
    return () => {
      active = false;
    };
  }, [load, url]);
  if (!preview) return null;
  return (
    <LinkPreview
      href={preview.url}
      site={preview.siteName}
      title={preview.title}
      description={preview.description ?? undefined}
      imageUri={preview.imageUrl ?? undefined}
      faviconUri={preview.faviconUrl ?? undefined}
    />
  );
}

function MessageContactsGroupPicker({
  assignment,
  t,
}: {
  readonly assignment: MessageContactsGroupAssignment;
  readonly t: Translate;
}) {
  const [expanded, setExpanded] = useState(false);
  const [input, setInput] = useState("");
  const group = input.trim();
  const title = t(
    assignment.contactCount >= 2 && assignment.contactCount <= 4
      ? "addToGroupTitleFew"
      : "addToGroupTitle",
  ).replace("{count}", String(assignment.contactCount));
  return (
    <Stack gap="$sm" testID="chat-contacts-group-picker">
      <Row gap="$xs">
        <Button
          flex={1}
          size="sm"
          variant="ghost"
          icon="FolderPlus"
          aria-expanded={expanded}
          onPress={() => setExpanded(true)}
        >
          {expanded ? title : t("addToGroupAction")}
        </Button>
        <IconButton
          icon="X"
          size="sm"
          accessibilityLabel={t("close")}
          onPress={assignment.onDismiss}
        />
      </Row>
      {expanded ? (
        <>
          {assignment.groupNames.length > 0 ? (
            <Row gap="$xs" flexWrap="wrap">
              {assignment.groupNames.map((g) => (
                <Chip
                  key={g}
                  label={g}
                  onPress={() => assignment.onAssign(g)}
                />
              ))}
            </Row>
          ) : null}
          <Row gap="$xs" alignItems="flex-end">
            <Stack flex={1}>
              <TextField
                label={t("groupPlaceholder")}
                hideLabel
                autoFocus
                value={input}
                onChangeText={setInput}
                placeholder={t("groupPlaceholder")}
                onSubmitEditing={() => {
                  if (group) assignment.onAssign(group);
                }}
              />
            </Stack>
            <Button
              disabled={!group}
              onPress={() => assignment.onAssign(group)}
            >
              {t("add")}
            </Button>
          </Row>
        </>
      ) : null}
    </Stack>
  );
}

const styles = StyleSheet.create({ row: { gap: space.md, minWidth: 0 } });
