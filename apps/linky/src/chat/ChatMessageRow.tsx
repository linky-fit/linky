import type { SharedListing } from "@linky-fit/linkstr";
import type { I18nKey, Translate } from "@linky-fit/linky-core/i18n/index";
import * as LC from "@linky-fit/linky-core/lib/chat";
import * as LM from "@linky-fit/linky-core/lib/misc";
import * as LWal from "@linky-fit/linky-core/lib/wallet";
import type { MessageContactsGroupAssignment } from "@linky-fit/linky-core/react/contacts";
import type { LocalNostrMessage as Msg } from "@linky-fit/linky-core/utils";
import type { BankPaymentOfferInfo } from "@linky-fit/proxy-payment";
import * as UI from "@linky-fit/ui";
import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { SharedListingCard } from "../collaboration/screens";
import { PrivateFileBubble, PrivateImageBubble } from "../files/AttachmentUi";
import { appApiOrigin } from "../platform/config";
import { replyArmHaptic } from "../platform/device";
import { BankOfferCard } from "../proxy/screens";
import * as Messa from "./MessagePills";
import { useMessageIdIn, type MessageIdSet } from "./useChatActions";
export interface ChatRowActions {
  onOpenActions: (m: Msg, lifted: boolean) => void;
  onReact: (m: Msg, emoji: string) => void;
  onReply: (m: Msg) => void;
  onOpenNpub: (npub: string) => void;
  onAddNpubs: (npubs: ReadonlyArray<string>, messageId: string) => void;
  onCycleUnit: (() => void) | undefined;
  onMintIconError: (url: string) => void;
  onPayReq: (m: Msg, req: LWal.CashuPaymentRequestMessageInfo) => void;
  onDeclineReq: (m: Msg) => void;
  onOpenOffer: (m: Msg, offer: BankPaymentOfferInfo) => void;
  onSettleOffer: (m: Msg) => Promise<void>;
  onOpenListing: (m: Msg, shared: SharedListing) => void;
}
export interface ChatRowCtx {
  readonly t: Translate;
  readonly canOpenOffer: boolean;
  readonly actions: ChatRowActions;
  readonly shownIds: MessageIdSet;
}
interface ChatMessageRowProps {
  readonly vm: LC.ChatMessageViewModel;
  readonly firstUnread: boolean;
  readonly ctx: ChatRowCtx;
  readonly fmt: (amount: number) => string;
  readonly tokenInfo: Messa.GetTokenInfo;
  readonly mintIcon: Messa.GetMintIcon;
  readonly contactInfo: Messa.GetContactInfo;
  readonly settleDisabled: boolean;
  readonly payBusy: boolean;
  readonly groupAssign: MessageContactsGroupAssignment | null;
  readonly preview?: boolean;
}
const REQ_STATUS: Record<string, [I18nKey, "accent" | "neutral" | "info"]> = {
  paid: ["paymentRequestStatusPaid", "accent"],
  declined: ["paymentRequestStatusDeclined", "neutral"],
  requested: ["paymentRequestStatusRequested", "info"],
};
const cap = (c: ReactNode) => (
  <UI.Text variant="caption" color="$colorMuted">
    {c}
  </UI.Text>
);
export const ChatMessageRow = memo(function ChatMessageRow(
  p: ChatMessageRowProps,
) {
  const { vm, ctx, preview = false } = p;
  const { t, actions, shownIds } = ctx;
  const [hovered, setHovered] = useState(false);
  const {
    message: msg,
    sharedListing,
    linkPreviewUrl: previewUrl,
    timeText,
  } = vm;
  const isOut = msg.direction === "out";
  const isPending = isOut && (msg.status ?? "sent") === "pending";
  const isDeleted = LC.isDeletedMessage(msg);
  const unsavedNpubs = useMemo(() => {
    if (
      isOut ||
      isDeleted ||
      vm.paymentRequestInfo ||
      vm.declineInfo ||
      vm.bankPaymentOfferInfo ||
      vm.privateImageInfo
    )
      return [];
    const set = new Set<string>();
    for (const e of vm.inlineEntities) {
      const c = e.kind === "npub" ? p.contactInfo(e.npub) : null;
      if (c && !c.isSaved) set.add(c.npub);
    }
    return [...set];
  }, [p, isDeleted, isOut, vm]);
  const tokenPill = (
    info: LWal.CashuTokenMessageInfo,
    key: string | undefined,
    Comp: typeof Messa.CashuTokenPill,
  ) => {
    const amt = p.fmt(info.amount ?? 0);
    const sk = LWal.cashuTokenStateKey(info, isOut);
    return (
      <Comp
        key={key}
        mintIcon={p.mintIcon(info.mintUrl)}
        label={amt}
        accessibilityLabel={[amt, info.mintDisplay, sk && t(sk)]
          .filter(Boolean)
          .join(" · ")}
        hint={
          info.isHiddenTestMint
            ? t("cashuTestMintHiddenHint")
            : (info.memo ?? (sk ? t(sk) : undefined))
        }
        tone={!info.isValid || info.isHiddenTestMint ? "neutral" : "accent"}
        onPress={actions.onCycleUnit}
        onMintIconError={actions.onMintIconError}
      />
    );
  };
  const inlineSegments = (entities: readonly LC.InlineEntity[]) => {
    const segments: ReactNode[] = [];
    let hasInlinePill = false;
    for (const e of entities) {
      if (e.kind === "text") segments.push(e.text);
      else if (e.kind === "npub") {
        const c = p.contactInfo(e.npub);
        if (c) hasInlinePill = true;
        segments.push(
          c ? (
            <Messa.ContactPill
              key={`npub-${e.start}`}
              info={c}
              onOpen={actions.onOpenNpub}
              showAdd={!c.isSaved}
            />
          ) : (
            e.text
          ),
        );
      } else {
        const tok = p.tokenInfo(e.kind === "link" ? e.displayText : e.text);
        if (tok) {
          hasInlinePill = true;
          segments.push(
            tokenPill(tok, `cashu-${e.start}`, Messa.CashuTokenPill),
          );
        } else if (e.kind === "link")
          segments.push(
            <UI.MessageLink key={`link-${e.start}`} href={e.url}>
              {e.displayText}
            </UI.MessageLink>,
          );
        else segments.push(e.text);
        if (e.kind === "link" && e.trailingText) segments.push(e.trailingText);
      }
    }
    return { segments, hasInlinePill };
  };
  const isTextLike =
    !isDeleted &&
    !vm.bankPaymentOfferInfo &&
    !vm.paymentRequestInfo &&
    !vm.declineInfo &&
    !vm.privateImageInfo &&
    !sharedListing;
  const standalone =
    isTextLike && vm.isStandaloneCashuToken ? p.tokenInfo(msg.content) : null;
  const hasTrailing = Boolean(
    previewUrl ||
    unsavedNpubs.length > 1 ||
    p.groupAssign?.messageId === msg.id,
  );
  const parsed =
    isTextLike && !standalone ? inlineSegments(vm.inlineEntities) : null;
  const plainText =
    parsed && !parsed.hasInlinePill && !hasTrailing ? parsed : null;
  const plainSegs = plainText && !vm.replyQuoteText ? plainText.segments : null;
  const useOverlay =
    plainText !== null &&
    Boolean(vm.replyQuoteText) &&
    (vm.showTime || vm.isSeen);
  const useBelow = Boolean(
    vm.paymentRequestInfo ||
    vm.bankPaymentOfferInfo ||
    vm.privateImageInfo ||
    sharedListing ||
    hasTrailing ||
    parsed?.hasInlinePill,
  );
  const body = (): ReactNode => {
    if (isDeleted)
      return (
        <UI.Row gap="$xs" alignItems="center">
          <UI.Icon name="Trash2" size="sm" color="$colorMuted" />
          <UI.Text color="$colorMuted" fontStyle="italic">
            {t("chatMessageDeleted")}
          </UI.Text>
        </UI.Row>
      );
    if (vm.bankPaymentOfferInfo) {
      const offer = vm.bankPaymentOfferInfo;
      return (
        <BankOfferCard
          info={offer}
          isOut={isOut}
          createdAtSec={msg.createdAtSec || 0}
          peerNotice={vm.bankPaymentOfferPeerNotice}
          canOpenDetails={ctx.canOpenOffer}
          canSettle={vm.canSettleBankPaymentOffer}
          settleDisabled={p.settleDisabled}
          formatDisplayedAmountText={p.fmt}
          t={t}
          onOpenDetails={() => actions.onOpenOffer(msg, offer)}
          onSettle={() => actions.onSettleOffer(msg)}
        />
      );
    }
    if (vm.paymentRequestInfo) {
      const req = vm.paymentRequestInfo;
      const status = vm.paymentRequestStatus ?? "requested";
      const [badgeKey, badgeTone] = REQ_STATUS[status] ?? REQ_STATUS.requested;
      return (
        <UI.Stack
          testID="chat-payment-request-card"
          data-status={status}
          gap="$sm"
          minWidth="$qr"
        >
          <UI.Row justifyContent="space-between" gap="$sm">
            <UI.Text eyebrow>{t("requestPaymentLabel")}</UI.Text>
            {(status !== "requested" || isOut) && (
              <UI.Pill size="sm" label={t(badgeKey)} tone={badgeTone} />
            )}
          </UI.Row>
          {req.amount === null ? (
            cap(t("paymentRequestAnyAmount"))
          ) : (
            <UI.Amount size="md" value={p.fmt(req.amount)} />
          )}
          {req.description ? cap(req.description) : null}
          {msg.isEdited && !isOut ? cap(t("paymentRequestChanged")) : null}
          {vm.canActOnPaymentRequest && (
            <UI.Row gap="$sm">
              <UI.Button
                flex={1}
                icon="HandCoins"
                loading={p.payBusy}
                disabled={vm.payPaymentRequestDisabled}
                tooltip={
                  vm.payPaymentRequestDisabled && !p.payBusy
                    ? t("payInsufficient")
                    : undefined
                }
                testID="chat-payment-request-pay"
                onPress={() => actions.onPayReq(msg, req)}
              >
                {t("pay")}
              </UI.Button>
              <UI.Button
                flex={1}
                icon="X"
                variant="secondary"
                onPress={() => actions.onDeclineReq(msg)}
              >
                {t("decline")}
              </UI.Button>
            </UI.Row>
          )}
        </UI.Stack>
      );
    }
    if (vm.declineInfo)
      return (
        <UI.Pill label={t("paymentRequestDeclinedMessage")} tone="neutral" />
      );
    if (vm.privateImageInfo)
      return (
        <PrivateAttachment
          payload={vm.privateImageInfo}
          message={msg}
          shownIds={shownIds}
        />
      );
    if (sharedListing)
      return (
        <UI.Stack width="$qr" maxWidth="100%">
          <SharedListingCard
            shared={sharedListing.shared}
            onOpen={() => actions.onOpenListing(msg, sharedListing.shared)}
          />
          {sharedListing.note ? (
            <>
              <UI.Divider marginVertical="$xs" />
              <UI.Text userSelect="text">
                {inlineSegments(vm.inlineEntities).segments}
              </UI.Text>
            </>
          ) : null}
        </UI.Stack>
      );
    if (standalone)
      return tokenPill(standalone, undefined, Messa.CashuTokenAmount);
    const { segments } = parsed ?? inlineSegments(vm.inlineEntities);
    return (
      <UI.Text
        userSelect="text"
        {...(Platform.OS !== "web" && useOverlay
          ? { "aria-label": msg.content }
          : {})}
      >
        {segments}
        {useOverlay && (
          <UI.MessageTimeReserve label={timeText} withIcon={vm.isSeen} />
        )}
      </UI.Text>
    );
  };
  const hasActions = !isDeleted && !vm.bankPaymentOfferInfo && !preview;
  const isWeb = Platform.OS === "web";
  const hoverProps =
    hasActions && isWeb
      ? {
          onMouseEnter: () => setHovered(true),
          onMouseLeave: () => setHovered(false),
          onContextMenu: (e: { preventDefault: () => void }) => {
            e.preventDefault();
            actions.onOpenActions(msg, false);
          },
        }
      : {};
  const line = (
    <UI.Stack flex={1} height={UI.border.hairline} backgroundColor="$accent" />
  );
  return (
    <View style={styles.row}>
      {vm.daySeparatorLabel !== null && !preview && (
        <UI.DaySeparator label={vm.daySeparatorLabel} />
      )}
      {p.firstUnread && !preview && (
        <UI.Row testID="chat-unread-divider" gap="$sm" alignItems="center">
          {line}
          <UI.Text variant="caption" bold color="$accentText">
            {t("chatUnreadDivider")}
          </UI.Text>
          {line}
        </UI.Row>
      )}
      {vm.isIdentityChange ? (
        <UI.DaySeparator label={t("chatIdentityChangedNotice")} />
      ) : (
        <UI.MessageBubble
          testID="chat-bubble"
          data-testid="chat-message"
          data-direction={isOut ? "out" : "in"}
          data-seen={vm.isSeen ? "true" : undefined}
          data-pending={isPending ? "true" : undefined}
          data-message-id={msg.id || undefined}
          data-rumor-id={msg.rumorId ?? undefined}
          data-deleted={isDeleted ? "true" : undefined}
          direction={isOut ? "outgoing" : "incoming"}
          groupPosition={vm.groupPosition}
          pending={isPending}
          plain={plainSegs !== null}
          textLabel={plainSegs === null ? undefined : msg.content}
          time={timeText}
          timeTone={isPending ? "warning" : "muted"}
          seenLabel={vm.isSeen ? t("chatSeenShort") : undefined}
          timeBelow={useBelow}
          timeOverlay={useOverlay}
          liftKey={hasActions ? msg.id : undefined}
          onLongPress={
            hasActions ? () => actions.onOpenActions(msg, !isWeb) : undefined
          }
          onSwipeReply={
            hasActions && vm.canReplyOrReact
              ? () => actions.onReply(msg)
              : undefined
          }
          onSwipeArm={
            hasActions && vm.canReplyOrReact ? replyArmHaptic : undefined
          }
          {...hoverProps}
          accessory={
            hasActions && isWeb ? (
              <UI.Stack opacity={hovered ? 1 : 0}>
                <UI.IconButton
                  icon="Ellipsis"
                  size="sm"
                  accessibilityLabel={t("chatMessageActions")}
                  onPress={() => actions.onOpenActions(msg, false)}
                />
              </UI.Stack>
            ) : null
          }
          footer={
            vm.reactions.length > 0 && !isDeleted ? (
              <UI.Row testID="message-reactions" gap="$xs" flexWrap="wrap">
                {vm.reactions.map((r) => (
                  <UI.Chip
                    key={r.emoji}
                    label={r.count > 1 ? `${r.emoji} ${r.count}` : r.emoji}
                    selected={r.reactedByMe}
                    onPress={() => actions.onReact(msg, r.emoji)}
                  />
                ))}
              </UI.Row>
            ) : null
          }
        >
          {plainSegs ?? (
            <>
              {vm.replyQuoteText && !isDeleted && (
                <UI.Stack
                  testID="chat-reply-quote"
                  borderLeftWidth={UI.border.emphasis}
                  borderColor="$info"
                  paddingLeft="$sm"
                >
                  <UI.Text
                    variant="caption"
                    color="$colorSubtle"
                    numberOfLines={2}
                  >
                    {vm.replyQuoteText}
                  </UI.Text>
                </UI.Stack>
              )}
              {body()}
              {unsavedNpubs.length > 1 ? (
                <UI.Button
                  size="sm"
                  variant="accent"
                  icon="Plus"
                  alignSelf="flex-start"
                  testID="chat-add-all-contacts"
                  onPress={() => actions.onAddNpubs(unsavedNpubs, msg.id)}
                >
                  {t("addAllContacts")}
                </UI.Button>
              ) : p.groupAssign?.messageId === msg.id ? (
                <MessageContactsGroupPicker a={p.groupAssign} t={t} />
              ) : null}
              {previewUrl && (
                <LinkPreviewCard
                  key={previewUrl}
                  url={previewUrl}
                  messageId={msg.id}
                  shownIds={shownIds}
                />
              )}
            </>
          )}
        </UI.MessageBubble>
      )}
    </View>
  );
});
function PrivateAttachment(p: {
  payload: LC.PrivateImageMessagePayload;
  message: Msg;
  shownIds: MessageIdSet;
}) {
  const shown = useMessageIdIn(p.shownIds, p.message.id);
  const Comp = LC.isPrivatePdfPayload(p.payload)
    ? PrivateFileBubble
    : PrivateImageBubble;
  return (
    <Comp
      payload={p.payload}
      rumorId={(p.message.rumorId ?? "").trim() || null}
      shown={shown}
    />
  );
}
function LinkPreviewCard(p: {
  url: string;
  messageId: string;
  shownIds: MessageIdSet;
}) {
  const shown = useMessageIdIn(p.shownIds, p.messageId);
  const [pv, setPv] = useState<LM.LinkPreview | null>(
    () => LM.getCachedPreview(p.url) ?? null,
  );
  const load = shown || LM.getCachedPreview(p.url) !== undefined;
  useEffect(() => {
    if (!load) return;
    let active = true;
    void LM.loadLinkPreview(p.url, appApiOrigin).then(
      (n) => active && setPv(n),
    );
    return () => void (active = false);
  }, [load, p.url]);
  return pv ? (
    <UI.LinkPreview
      href={pv.url}
      site={pv.siteName}
      title={pv.title}
      description={pv.description ?? undefined}
      imageUri={pv.imageUrl ?? undefined}
      faviconUri={pv.faviconUrl ?? undefined}
    />
  ) : null;
}
function MessageContactsGroupPicker({
  a,
  t,
}: {
  a: MessageContactsGroupAssignment;
  t: Translate;
}) {
  const [expanded, setExpanded] = useState(false);
  const [input, setInput] = useState("");
  const group = input.trim();
  const title = t(
    a.contactCount >= 2 && a.contactCount <= 4
      ? "addToGroupTitleFew"
      : "addToGroupTitle",
  ).replace("{count}", String(a.contactCount));
  return (
    <UI.Stack gap="$sm" testID="chat-contacts-group-picker">
      <UI.Row gap="$xs">
        <UI.Button
          flex={1}
          size="sm"
          variant="ghost"
          icon="FolderPlus"
          aria-expanded={expanded}
          onPress={() => setExpanded(true)}
        >
          {expanded ? title : t("addToGroupAction")}
        </UI.Button>
        <UI.IconButton
          icon="X"
          size="sm"
          accessibilityLabel={t("close")}
          onPress={a.onDismiss}
        />
      </UI.Row>
      {expanded && (
        <>
          {a.groupNames.length > 0 && (
            <UI.Row gap="$xs" flexWrap="wrap">
              {a.groupNames.map((g) => (
                <UI.Chip key={g} label={g} onPress={() => a.onAssign(g)} />
              ))}
            </UI.Row>
          )}
          <UI.Row gap="$xs" alignItems="flex-end">
            <UI.Stack flex={1}>
              <UI.TextField
                label={t("groupPlaceholder")}
                hideLabel
                autoFocus
                value={input}
                onChangeText={setInput}
                placeholder={t("groupPlaceholder")}
                onSubmitEditing={() => group && a.onAssign(group)}
              />
            </UI.Stack>
            <UI.Button disabled={!group} onPress={() => a.onAssign(group)}>
              {t("add")}
            </UI.Button>
          </UI.Row>
        </>
      )}
    </UI.Stack>
  );
}
const styles = StyleSheet.create({ row: { gap: UI.space.md, minWidth: 0 } });
