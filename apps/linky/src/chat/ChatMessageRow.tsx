import { readOnlyBankPaymentOfferLabel } from "@linky-fit/linky-core/lib/bankPaymentOfferLabels";
import { isFeatureEnabled } from "@linky-fit/linky-core/platform/features";
import type { MintUrl } from "@linky-fit/linkshu";
import { MintPayButton } from "../wallet/PaymentMint";
import type { SharedListing } from "@linky-fit/linkstr";
import type { Translate } from "@linky-fit/linky-core/i18n/index";
import type { MessageContactsGroupAssignment } from "@linky-fit/linky-core/react/contacts/useNpubMessageContacts";
import type {
  ChatMessageViewModel,
  InlineEntity,
} from "@linky-fit/linky-core/lib/chatMessageViewModels";
import { isDeletedMessage } from "@linky-fit/linky-core/lib/deletedMessage";
import type { CashuPaymentRequestMessageInfo } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import {
  cashuTokenStateKey,
  type CashuTokenMessageInfo,
} from "@linky-fit/linky-core/lib/tokenMessageInfo";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import type { BankPaymentOfferInfo } from "@linky-fit/proxy-payment";
import {
  Amount,
  Divider,
  Button,
  DaySeparator,
  Icon,
  MessageLink,
  MessageTimeReserve,
  Pill,
  Row,
  space,
  Stack,
  Text,
  VirtualListHighlight,
} from "@linky-fit/ui";
import { memo, useMemo, type ReactNode } from "react";
import { PrivateAttachment } from "./ChatAttachments";
import type { MessageIdSet } from "./conversationStores";
import { Platform, StyleSheet, View } from "react-native";
import { ChatBubble, UnreadDivider } from "./ChatBubble";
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

export interface ChatRowActions {
  /** `lifted` after a native long press, whose finger goes on to steer the lifted menu; the web's menus open a sheet. */
  onOpenActions: (message: LocalNostrMessage, lifted: boolean) => void;
  onReact: (message: LocalNostrMessage, emoji: string) => void;
  onReply: (message: LocalNostrMessage) => void;
  /** Scrolls to the message with this `id`, e.g. the one a reply quotes. */
  onShowMessage: (messageId: string) => void;
  onOpenNpubContact: (npub: string) => void;
  onAddNpubContacts: (npubs: ReadonlyArray<string>, messageId: string) => void;
  onReviewToken?: (item: NonNullable<CashuTokenMessageInfo["review"]>) => void;
  onCycleDisplayUnit: (() => void) | undefined;
  onMintIconError: (url: string) => void;
  onPayPaymentRequest: (
    message: LocalNostrMessage,
    request: CashuPaymentRequestMessageInfo,
    sourceMint?: MintUrl,
  ) => Promise<void> | void;
  onDeclinePaymentRequest: (message: LocalNostrMessage) => void;
  onOpenBankPaymentOffer: (
    message: LocalNostrMessage,
    offer: BankPaymentOfferInfo,
  ) => void;
  onSettleBankPaymentOffer: (
    message: LocalNostrMessage,
    sourceMint?: MintUrl,
  ) => Promise<void>;
  onOpenSharedListing: (
    message: LocalNostrMessage,
    shared: SharedListing,
  ) => void;
}

export interface ChatMessageRowProps {
  readonly viewModel: ChatMessageViewModel;
  /** The first message the user had not read when the conversation opened. */
  readonly firstUnread: boolean;
  readonly t: Translate;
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
  /** The messages that have been on screen, after which their attachment and link preview load. */
  readonly shownIds: MessageIdSet;
  /** Drawn alone as the lifted copy of a long-pressed message: no day or unread line, no gestures. */
  readonly reveal?: ((id: string) => void) | undefined;
  readonly preview?: boolean | undefined;
}

/** One message of a conversation, with the day it starts and its reactions. */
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
  reveal,
  preview = false,
}: ChatMessageRowProps) {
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
  const createdAtSec = message.createdAtSec || 0;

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
    for (const entity of viewModel.inlineEntities) {
      if (entity.kind !== "npub") continue;
      const contact = getNpubMessageContactInfo(entity.npub);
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
    const review = !isOut && info.review;
    const hint = review
      ? t("mintReview")
      : info.isHiddenTestMint
        ? t("cashuTestMintHiddenHint")
        : (info.memo ?? (stateKey ? t(stateKey) : undefined));
    return (
      <Component
        key={key}
        mintIcon={getMintIconUrl(review ? null : info.mintUrl)}
        label={amountText}
        accessibilityLabel={[
          amountText,
          info.mintDisplay,
          review ? t("mintReview") : stateKey && t(stateKey),
        ]
          .filter(Boolean)
          .join(" · ")}
        hint={hint}
        tone={
          review || !info.isValid || info.isHiddenTestMint
            ? "neutral"
            : "accent"
        }
        onPress={
          review
            ? () => actions.onReviewToken?.(review)
            : actions.onCycleDisplayUnit
        }
        onMintIconError={actions.onMintIconError}
      />
    );
  };

  const inlineSegments = (
    entities: readonly InlineEntity[],
  ): { readonly segments: ReactNode[]; readonly hasInlinePill: boolean } => {
    const segments: ReactNode[] = [];
    let hasInlinePill = false;
    for (const entity of entities) {
      if (entity.kind === "text") {
        segments.push(entity.text);
      } else if (entity.kind === "link") {
        // A share link such as https://linky.fit/cashu/#<token> carries the token itself.
        const linkToken = getCashuTokenMessageInfo(entity.displayText);
        if (linkToken) {
          hasInlinePill = true;
          segments.push(
            tokenPill(linkToken, `cashu-${entity.start}`, CashuTokenPill),
          );
        } else {
          segments.push(
            <MessageLink key={`link-${entity.start}`} href={entity.url}>
              {entity.displayText}
            </MessageLink>,
          );
        }
        if (entity.trailingText) segments.push(entity.trailingText);
      } else if (entity.kind === "npub") {
        const contact = getNpubMessageContactInfo(entity.npub);
        if (contact) hasInlinePill = true;
        segments.push(
          contact ? (
            <ContactPill
              key={`npub-${entity.start}`}
              info={contact}
              onOpen={actions.onOpenNpubContact}
              showAdd={!contact.isSaved}
            />
          ) : (
            entity.text
          ),
        );
      } else {
        const token = getCashuTokenMessageInfo(entity.text);
        if (token) hasInlinePill = true;
        segments.push(
          token
            ? tokenPill(token, `cashu-${entity.start}`, CashuTokenPill)
            : entity.text,
        );
      }
    }
    return { segments, hasInlinePill };
  };

  const isTextLikeBody =
    !isDeleted &&
    !viewModel.bankPaymentOfferInfo &&
    !viewModel.paymentRequestInfo &&
    !viewModel.declineInfo &&
    !viewModel.privateImageInfo &&
    !sharedListing;
  const standalone =
    isTextLikeBody && viewModel.isStandaloneCashuToken
      ? getCashuTokenMessageInfo(message.content)
      : null;
  const isPlainTextBody = isTextLikeBody && !standalone;
  const hasTrailingBlock = Boolean(
    previewUrl ||
    unsavedNpubs.length > 1 ||
    contactsGroupAssignment?.messageId === message.id,
  );
  const plainTextParsed = isPlainTextBody
    ? inlineSegments(viewModel.inlineEntities)
    : null;
  const plainText =
    plainTextParsed && !plainTextParsed.hasInlinePill && !hasTrailingBlock
      ? plainTextParsed
      : null;
  // A reply quote keeps the time overlaid on a reserve inside its text; other plain text takes the bubble's lean path.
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
    const offer = viewModel.bankPaymentOfferInfo;
    if (offer && !isFeatureEnabled("proxyPayments"))
      return <Text>{readOnlyBankPaymentOfferLabel(offer, !isOut, t)}</Text>;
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
          onSettle={(sourceMint) =>
            actions.onSettleBankPaymentOffer(message, sourceMint)
          }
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
                  status === "pending"
                    ? t("transactionPending")
                    : status === "paid"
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
            <Row gap="$xs">
              <MintPayButton
                key={message.id}
                amountSat={request.amount}
                paddingHorizontal="$xs"
                loading={payPaymentRequestBusy}
                disabled={viewModel.payPaymentRequestDisabled}
                tooltip={
                  viewModel.payPaymentRequestDisabled && !payPaymentRequestBusy
                    ? t("payInsufficient")
                    : undefined
                }
                testID="chat-payment-request-pay"
                onPay={(sourceMint) =>
                  actions.onPayPaymentRequest(message, request, sourceMint)
                }
              >
                {t("pay")}
              </MintPayButton>
              <Button
                flex={1}
                paddingHorizontal="$xs"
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
    if (reveal && (file || sharedListing?.shared.listing.image))
      return (
        <Button
          size="sm"
          icon="Eye"
          variant="secondary"
          onPress={() => reveal(message.id)}
        >
          {t("revealAttachment")}
        </Button>
      );
    if (file)
      return (
        <PrivateAttachment
          payload={file}
          messageId={message.id}
          rumorId={(message.rumorId ?? "").trim() || null}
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

  const { repliedMessageId } = viewModel;
  // An offer row is the offer's state, not a message to reply to or delete.
  const hasActions = !isDeleted && !viewModel.bankPaymentOfferInfo && !preview;
  return (
    <View style={styles.row}>
      {daySeparatorLabel !== null && !preview ? (
        <DaySeparator label={daySeparatorLabel} />
      ) : null}
      {firstUnread && !preview ? <UnreadDivider /> : null}
      <VirtualListHighlight>
        {isIdentityChange ? (
          <DaySeparator label={t("chatIdentityChangedNotice")} />
        ) : (
          <ChatBubble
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
            messageId={message.id}
            actionsLabel={t("chatMessageActions")}
            onOpen={
              hasActions
                ? (lifted) => actions.onOpenActions(message, lifted)
                : undefined
            }
            onReply={
              hasActions && viewModel.canReplyOrReact
                ? () => actions.onReply(message)
                : undefined
            }
            reactions={isDeleted ? [] : viewModel.reactions}
            onReact={(emoji) => actions.onReact(message, emoji)}
            quote={isDeleted ? null : viewModel.replyQuoteText}
            onQuotePress={
              repliedMessageId && !preview
                ? () => actions.onShowMessage(repliedMessageId)
                : undefined
            }
          >
            {plainSegments ?? (
              <>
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
                {previewUrl && !reveal ? (
                  <LinkPreviewCard
                    key={previewUrl}
                    url={previewUrl}
                    messageId={message.id}
                    shownIds={shownIds}
                  />
                ) : null}
              </>
            )}
          </ChatBubble>
        )}
      </VirtualListHighlight>
    </View>
  );
});

const styles = StyleSheet.create({ row: { gap: space.md, minWidth: 0 } });
