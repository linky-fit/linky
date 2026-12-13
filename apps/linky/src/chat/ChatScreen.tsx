import { decodeNpub, parsePubkey } from "@linky-fit/linkstr";
import { useAtomValue as useV } from "@linky-fit/linkstr-react";
import { MessageId } from "@linky-fit/linksync";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import * as LC from "@linky-fit/linky-core/lib/chat";
import * as LCon from "@linky-fit/linky-core/lib/contacts";
import * as LEmoji from "@linky-fit/linky-core/lib/reactionEmojis";
import * as LWal from "@linky-fit/linky-core/lib/wallet";
import * as RCon from "@linky-fit/linky-core/react/contacts";
import { useEmojiSearchIndex } from "@linky-fit/linky-core/react/messages";
import * as RMisc from "@linky-fit/linky-core/react/misc";
import * as RW from "@linky-fit/linky-core/react/wallet";
import * as SCon from "@linky-fit/linky-core/state/contacts";
import * as SMsg from "@linky-fit/linky-core/state/messages";
import * as SSes from "@linky-fit/linky-core/state/session";
import { payWithCashuEnabledAtom } from "@linky-fit/linky-core/state/wallet";
import * as U from "@linky-fit/linky-core/utils";
import * as UI from "@linky-fit/ui";
import { Redirect, useFocusEffect } from "expo-router";
import * as React from "react";
import { Keyboard, Platform, type ScrollViewProps } from "react-native";
import { useDerivedValue } from "react-native-reanimated";
import { useNearbyContact } from "../beacon/useBeacon";
import { useDiagnosticsState } from "../diagnostics/diagnostics";
import { useAttachmentActions } from "../files/attachments";
import { AppScreen } from "../navigation/AppScreen";
import { ChatColumn, ChatScrollView } from "../navigation/keyboard";
import { useKeyboardMoving } from "../navigation/keyboardMotion";
import * as Nav from "../navigation/navigate";
import { liftHaptic, selectionHaptic } from "../platform/device";
import { bankPaymentOfferStorage } from "../platform/storage";
import { useWalletCommands } from "../wallet/hooks";
import { ChatComposer, type ChatCommands } from "./ChatComposer";
import {
  ChatMessageRow,
  type ChatRowActions,
  type ChatRowCtx,
} from "./ChatMessageRow";
import type { NpubMessageContactInfo } from "./MessagePills";
import { useObserveOpenChat } from "./openChat";
import * as UseCh from "./useChatActions";
const PAGE_SIZE = 60;
const idOf = (id: string) => id;
const keyOfRow = (vm: LC.ChatMessageViewModel) => vm.message.id;
const noToken = (): LWal.CashuTokenMessageInfo | null => null;
const noContact = (): NpubMessageContactInfo | null => null;
const NO_MINT: U.MintIcon = {
  failed: false,
  host: null,
  origin: null,
  url: null,
};
const noMint = (): U.MintIcon => NO_MINT;
const plainAmt = (n: number): string => String(n);
const NEARBY = {
  nearby: "nearby",
  buy: "nearbyBuys",
  sell: "nearbySells",
} as const;
const EMOJI_KEYS: Record<
  (typeof LEmoji.REACTION_EMOJI_GROUPS)[number]["id"],
  I18nKey
> = {
  smileysAndPeople: "chatEmojiGroupSmileysAndPeople",
  animalsAndNature: "chatEmojiGroupAnimalsAndNature",
  foodAndDrink: "chatEmojiGroupFoodAndDrink",
  activities: "chatEmojiGroupActivities",
  travelAndPlaces: "chatEmojiGroupTravelAndPlaces",
  objects: "chatEmojiGroupObjects",
  symbols: "chatEmojiGroupSymbols",
  flags: "chatEmojiGroupFlags",
};
export function ChatScreen() {
  const { t } = RMisc.useTranslation();
  const route = Nav.useRoute("chat");
  const contacts = useV(SCon.contactsAtom);
  const cLoaded = useV(SCon.contactsLoadedAtom);
  const mLoaded = useV(SMsg.messagesLoadedAtom);
  const unknownNames = useV(SCon.unknownNamesAtom);
  const { unknownContacts } = RCon.useDisplayContacts();
  const knownIds = React.useMemo(() => {
    if (!cLoaded || !mLoaded) return null;
    const opened = Object.keys(unknownNames).flatMap((n) => {
      const id = LCon.buildUnknownContactId(decodeNpub(n));
      return id ? [id] : [];
    });
    return [...contacts, ...unknownContacts]
      .map((c) => String(c.id))
      .concat(opened);
  }, [cLoaded, contacts, mLoaded, unknownContacts, unknownNames]);
  const chat = Nav.useRouteItem("chat", "id", knownIds, idOf);
  useDiagnosticsState("ui.chat", { state: chat._tag });
  if (route === null || chat._tag === "NotFound")
    return <Redirect href={Nav.routePath({ kind: "contacts" })} />;
  if (chat._tag === "Loading")
    return (
      <AppScreen route={route} fill>
        <UI.LoadingState label={t("loading")} />
      </AppScreen>
    );
  return <Conversation key={chat.value} route={route} chatId={chat.value} />;
}
function Conversation(p: { route: Nav.RouteOf<"chat">; chatId: string }) {
  const { t } = RMisc.useTranslation();
  const contact = RCon.useChatContactById(p.chatId);
  const onViewable = useObserveOpenChat(p.chatId);
  return contact === null ? (
    <AppScreen route={p.route} fill>
      <UI.EmptyState title={t("contactNotFound")} />
    </AppScreen>
  ) : (
    <ConversationBody {...p} contact={contact} onViewable={onViewable} />
  );
}
function ConversationBody(p: {
  route: Nav.RouteOf<"chat">;
  chatId: string;
  contact: RCon.ChatSelectedContact;
  onViewable: (keys: ReadonlyArray<string>) => void;
}) {
  const { route, chatId, contact, onViewable } = p;
  const { lang, t } = RMisc.useTranslation();
  const { push, replace } = Nav.useNavigate();
  const tabsAtBottom = Nav.useTabsAtBottom();
  const { formatDisplayedAmountText: fmtAmt } = RMisc.useDisplayAmounts();
  const { allowedDisplayCurrencies, cycleDisplayCurrency } =
    RMisc.useDisplayCurrencyCycle();
  const { getMintIconUrl, markMintIconFailed } = RW.useMintIcons();
  const inv = RW.useWalletInventory();
  const wBal = RW.useWalletBalanceOf(
    inv,
    useV(SSes.platformAtom).config.mainMintUrl,
  );
  const balance = inv.loaded ? wBal : null;
  const tokenInfo = RW.useCashuTokenMessageInfoOf(inv);
  const contactInfo = RCon.useNpubMessageContactInfo();
  const receivedByReq = RW.useReceivedSatByRequestId();
  const reactions = useV(SMsg.reactionsByMessageIdAtom);
  const chatMessages = useV(SMsg.chatMessagesAtom(chatId));
  useDiagnosticsState("ui.conversation", { messages: chatMessages.length });
  const offerMsgs = useV(SMsg.bankPaymentOfferMessagesAtom);
  const conversation = React.useMemo(() => {
    const offers = offerMsgs.filter((m) => m.contactId === chatId);
    return offers.length
      ? LWal.mergeBankPaymentOffersIntoChatMessages(chatMessages, offers)
      : chatMessages;
  }, [offerMsgs, chatId, chatMessages]);
  const ownPubkey = useV(SSes.currentPubkeyAtom);
  const payWithCashu = useV(payWithCashuEnabledAtom);
  const walletCmds = useWalletCommands();
  const contacts = useV(SCon.contactsAtom);
  const pictures = RCon.useNostrPictureByNpub();
  const editTarget = UI.useTourTarget("contact-edit");
  const list = React.useRef<UI.VirtualListHandle>(null);
  const commands = React.useRef<ChatCommands>(null);
  const menu = React.useRef<{
    readonly open: (id: string, lifted: boolean) => void;
  }>(null);
  const lift = UI.useMessageLift();
  const menuShown = useDerivedValue(
    () => lift.active.get() && lift.progress.get() > 0,
  );
  const [shownIds] = React.useState(UseCh.createMessageIdSet);
  const [away] = React.useState(() => UseCh.createValueStore(false));
  const [buildVMs] = React.useState(LC.createChatMessageViewModelsBuilder);
  const setFrameOffset = React.useCallback(
    (top: number) => lift.frameOffsetY.set(-top),
    [lift],
  );
  const [visibleCount, setVisibleCount] = React.useState(PAGE_SIZE);
  const [confirmBlock, setConfirmBlock] = React.useState(false);
  const navigate = React.useCallback<RCon.ContactsNavigate>(
    (d) =>
      d.kind === "contacts" || d.kind === "profile"
        ? Nav.openTab(d.kind, tabsAtBottom)
        : d.kind === "chat"
          ? replace(d)
          : push(d),
    [push, replace, tabsAtBottom],
  );
  const openPay = RCon.useOpenContactPay(navigate);
  const openNpub = RCon.useOpenNpubMessageContact(navigate);
  const { addNpubMessageContacts, contactsGroupAssignment: groupAssign } =
    RCon.useNpubMessageContacts();
  const { addUnknownContactFromChat, blockUnknownContactFromChat } =
    RCon.useUnknownSenderActions(contact, navigate);
  const scrollLatest = React.useCallback(
    () => list.current?.scrollToStart({ animated: false }),
    [],
  );
  const scrollStart = React.useCallback(
    () => list.current?.scrollToStart(),
    [],
  );
  const observeKeys = React.useCallback(
    (keys: ReadonlyArray<string>) => {
      onViewable(keys);
      shownIds.add(keys);
    },
    [onViewable, shownIds],
  );
  const [unreadAfterSec] = React.useState(
    () => contacts.find((c) => c.id === chatId)?.chatLastSeenAtSec ?? 0,
  );
  const npub = U.normalizeNpubIdentifier(contact.npub ?? "");
  const isUnknown = contact.isUnknownContact === true;
  const ln = (contact.lnAddress ?? "").trim();
  const busy = balance?.cashuIsBusy ?? false;
  const afterMelt = balance?.cashuBalanceAfterMelt ?? 0;
  const viewModels = React.useMemo(
    () =>
      buildVMs({
        bankPaymentOfferMessages: offerMsgs,
        cashuBalanceAfterMelt: afterMelt,
        cashuIsBusy: busy,
        chatMessages: conversation,
        chatOwnPubkeyHex: ownPubkey,
        formatDisplayedAmountText: fmtAmt,
        lang,
        peerSeenSinceSec: contact.chatPeerSeenSinceSec ?? 0,
        peerSeenUpToSec: contact.chatPeerSeenAtSec ?? 0,
        reactionsByMessageId: reactions,
        receivedSatByRequestId: receivedByReq,
        t,
        tailCount: visibleCount,
      }),
    [
      afterMelt,
      buildVMs,
      busy,
      contact.chatPeerSeenAtSec,
      contact.chatPeerSeenSinceSec,
      conversation,
      fmtAmt,
      lang,
      offerMsgs,
      ownPubkey,
      reactions,
      receivedByReq,
      t,
      visibleCount,
    ],
  );
  const firstUnreadId = React.useMemo(
    () =>
      unreadAfterSec > 0
        ? (chatMessages.find(
            (m) =>
              m.direction === "in" && (m.createdAtSec || 0) > unreadAfterSec,
          )?.id ?? null)
        : null,
    [chatMessages, unreadAfterSec],
  );
  const rows = React.useMemo(() => [...viewModels].reverse(), [viewModels]);
  const canCycle = allowedDisplayCurrencies.length > 1;
  const latest = RMisc.useLatest({
    openNpub,
    addNpubMessageContacts,
    cycleDisplayCurrency,
    markMintIconFailed,
    walletCmds,
    push,
  });
  const rowActions = React.useMemo<ChatRowActions>(
    () => ({
      onOpenActions: (m, lifted) => menu.current?.open(m.id, lifted),
      onReact: (m, emoji) => commands.current?.react(m, emoji),
      onReply: (m) => commands.current?.reply(m),
      onOpenNpub: (n) => latest.current.openNpub(n),
      onAddNpubs: (ns, mid) => latest.current.addNpubMessageContacts(ns, mid),
      onCycleUnit: canCycle
        ? () => latest.current.cycleDisplayCurrency()
        : undefined,
      onMintIconError: (url) => latest.current.markMintIconFailed(url),
      onPayReq: (m, req) =>
        void latest.current.walletCmds?.().payChatPaymentRequest(m, req),
      onDeclineReq: (m) => void commands.current?.declinePaymentRequest(m),
      onOpenOffer: (m, offer) => {
        bankPaymentOfferStorage.setBankPaymentOfferMinimized(
          m.contactId,
          offer.offerId,
          false,
        );
        latest.current.push({
          kind: "bankPaymentOffer",
          id: m.contactId,
          offerId: offer.offerId,
        });
      },
      onSettleOffer: async (m) => {
        await latest.current.walletCmds?.().settleBankPaymentOffer(m);
      },
      onOpenListing: (m, { author, listing }) => {
        const mid = MessageId.fromUnknown(m.id);
        const id = { author, listingId: listing.id };
        latest.current.push(
          mid.ok
            ? { kind: "sharedListing", id, messageId: mid.value }
            : { kind: "listing", id },
        );
      },
    }),
    [canCycle, latest],
  );
  const rowCtx = React.useMemo<ChatRowCtx>(
    () => ({ t, canOpenOffer: !isUnknown, actions: rowActions, shownIds }),
    [isUnknown, rowActions, shownIds, t],
  );
  const composerHelpers = React.useMemo(
    () => ({ fmt: fmtAmt, tokenInfo, mintIcon: getMintIconUrl, contactInfo }),
    [contactInfo, fmtAmt, getMintIconUrl, tokenInfo],
  );
  const onTop = Nav.useCurrentRoute()?.kind === "chat";
  React.useEffect(() => {
    if (isUnknown || !onTop) return;
    const oid = LWal.bankPaymentOfferToOpen(
      offerMsgs,
      chatId,
      U.nowSeconds(),
      (id) => bankPaymentOfferStorage.isBankPaymentOfferMinimized(chatId, id),
    );
    if (oid) push({ kind: "bankPaymentOffer", id: chatId, offerId: oid });
  }, [offerMsgs, chatId, isUnknown, onTop, push]);
  const savedId = isUnknown ? null : contacts.find((c) => c.id === chatId)?.id;
  const hasRecipient = Boolean(npub || (contact.unknownPubkeyHex ?? "").trim());
  const canPay = !isUnknown && (Boolean(ln) || (payWithCashu && Boolean(npub)));
  const canStartPay = Boolean(ln || npub) && (balance?.cashuBalance ?? 0) > 0;
  const payment = React.useMemo(
    () => ({
      canPay,
      canRequest: !isUnknown && hasRecipient,
      canStartPay,
      busy,
      isFeedbackContact: npub === U.FEEDBACK_CONTACT_NPUB,
      pay: () => openPay(chatId, true),
      request: () => openPay(chatId, true, "request"),
    }),
    [canPay, canStartPay, busy, chatId, hasRecipient, isUnknown, npub, openPay],
  );
  const convLen = conversation.length;
  const onEnd = React.useCallback(
    () => setVisibleCount((c) => (c < convLen ? c + PAGE_SIZE : c)),
    [convLen],
  );
  const emptyList = React.useMemo(
    () => <UI.EmptyState title={t("chatEmpty")} />,
    [t],
  );
  const settleDisabled = balance?.cashuIsBusy ?? true;
  const renderRow = React.useCallback(
    (vm: LC.ChatMessageViewModel, preview = false) => {
      const amounts =
        vm.hasCashuText ||
        vm.paymentRequestInfo !== null ||
        vm.bankPaymentOfferInfo !== null;
      return (
        <ChatMessageRow
          vm={vm}
          firstUnread={vm.message.id === firstUnreadId}
          ctx={rowCtx}
          fmt={amounts ? fmtAmt : plainAmt}
          tokenInfo={vm.hasCashuText ? tokenInfo : noToken}
          mintIcon={vm.hasCashuText ? getMintIconUrl : noMint}
          contactInfo={vm.hasNpubText ? contactInfo : noContact}
          settleDisabled={vm.bankPaymentOfferInfo !== null && settleDisabled}
          payBusy={vm.paymentRequestInfo !== null && busy}
          groupAssign={
            groupAssign?.messageId === vm.message.id ? groupAssign : null
          }
          preview={preview}
        />
      );
    },
    [
      busy,
      contactInfo,
      firstUnreadId,
      fmtAmt,
      getMintIconUrl,
      groupAssign,
      rowCtx,
      settleDisabled,
      tokenInfo,
    ],
  );
  const renderPreview = React.useCallback(
    (vm: LC.ChatMessageViewModel) => renderRow(vm, true),
    [renderRow],
  );
  const renderScroll = React.useCallback(
    (props: ScrollViewProps) => (
      <ChatScrollView
        {...props}
        onContentInsetTopChange={
          Platform.OS === "android" ? setFrameOffset : undefined
        }
        freeze={menuShown}
      />
    ),
    [menuShown, setFrameOffset],
  );
  const name = (contact.name ?? "").trim();
  return (
    <ChatMessageMenuHost
      ref={menu}
      lift={lift}
      viewModels={viewModels}
      commands={commands}
      renderPreview={renderPreview}
    >
      <AppScreen
        route={route}
        fill
        ownsKeyboard
        onBack={undefined}
        content={
          <UI.Pressable
            gap="$sm"
            flexShrink={1}
            testID="open-contact"
            aria-label={savedId ? t("contact") : t("messagesTitle")}
            disabled={!savedId}
            onPress={() => savedId && push({ kind: "contact", id: savedId })}
          >
            <UI.Avatar
              name={name}
              uri={LCon.contactPictureUrl(npub ?? "", pictures) ?? undefined}
              size="sm"
            />
            <UI.Text variant="title" color="$colorStrong" numberOfLines={1}>
              {name || t("messagesTitle")}
            </UI.Text>
          </UI.Pressable>
        }
        trailing={
          savedId ? (
            <UI.IconButton
              icon="Pencil"
              size="sm"
              accessibilityLabel={t("edit")}
              testID="chat-edit-contact"
              ref={editTarget}
              onPress={() => push({ kind: "contactEdit", id: savedId })}
            />
          ) : null
        }
      >
        <UI.Stack testID="chat-panel" flex={1} minHeight={0} gap="$none">
          <ChatNearbyBanner npub={npub || null} />
          {isUnknown && (
            <UI.Stack paddingHorizontal="$xl" paddingTop="$sm">
              <UI.Notice
                tone="accent"
                icon="Info"
                title={t("chatUnknownContactWarning")}
                description={
                  <UI.Row gap="$sm" paddingTop="$xs">
                    <UI.Button
                      flex={1}
                      testID="chat-unknown-add"
                      onPress={() => void addUnknownContactFromChat()}
                    >
                      {t("addContact")}
                    </UI.Button>
                    <UI.Button
                      flex={1}
                      variant="secondary"
                      testID="chat-unknown-block"
                      onPress={() => setConfirmBlock(true)}
                    >
                      {t("blockContact")}
                    </UI.Button>
                  </UI.Row>
                }
              />
            </UI.Stack>
          )}
          {!hasRecipient && (
            <UI.Stack paddingHorizontal="$xl" paddingTop="$sm">
              <UI.Notice tone="accent" title={t("chatMissingContactNpub")} />
            </UI.Stack>
          )}
          <ChatColumn
            list={
              <UI.Stack flex={1} minHeight={0} position="relative">
                <UI.VirtualList
                  ref={list}
                  testID="chat-messages"
                  inverted
                  gap="xxs"
                  gutter="lg"
                  data={rows}
                  keyOf={keyOfRow}
                  renderScrollComponent={renderScroll}
                  onEndReached={onEnd}
                  onAwayFromStartChange={away.set}
                  onViewableKeysChange={observeKeys}
                  empty={emptyList}
                  renderItem={renderRow}
                />
              </UI.Stack>
            }
            composer={
              <>
                <ScrollToLatestButton away={away} onPress={scrollStart} />
                <ChatComposer
                  chatId={chatId}
                  contact={contact}
                  messages={chatMessages}
                  hasRecipient={hasRecipient}
                  onSent={scrollLatest}
                  commandsRef={commands}
                  helpers={composerHelpers}
                  payment={payment}
                />
              </>
            }
          />
        </UI.Stack>
        <UI.Dialog
          open={confirmBlock}
          onOpenChange={setConfirmBlock}
          title={t("chatUnknownContactBlockConfirm")}
          actions={
            <>
              <UI.Button
                variant="danger"
                testID="chat-unknown-block-confirm"
                onPress={() => {
                  setConfirmBlock(false);
                  commands.current?.clearDraft();
                  void blockUnknownContactFromChat();
                }}
              >
                {t("blockContact")}
              </UI.Button>
              <UI.Button
                variant="secondary"
                onPress={() => setConfirmBlock(false)}
              >
                {t("cancel")}
              </UI.Button>
            </>
          }
        />
      </AppScreen>
    </ChatMessageMenuHost>
  );
}
const ChatNearbyBanner = React.memo(function ChatNearbyBanner({
  npub,
}: {
  npub: string | null;
}) {
  const { t } = RMisc.useTranslation();
  const state = useNearbyContact(npub ? parsePubkey(npub) : null);
  return state ? <UI.NearbyBanner label={t(NEARBY[state])} /> : null;
});
function ChatMessageMenuHost({
  ref,
  lift,
  viewModels,
  commands,
  renderPreview,
  children,
}: {
  ref: React.Ref<{ readonly open: (id: string, lifted: boolean) => void }>;
  lift: UI.MessageLift;
  viewModels: ReadonlyArray<LC.ChatMessageViewModel>;
  commands: React.RefObject<ChatCommands | null>;
  renderPreview: (vm: LC.ChatMessageViewModel) => React.ReactElement;
  children: React.ReactNode;
}) {
  const { t } = RMisc.useTranslation();
  const [open, setOpen] = React.useState<{
    id: string;
    lifted: boolean;
    catalog: boolean;
  } | null>(null);
  const [fileActions, setFileActions] =
    React.useState<UseCh.AttachmentActions | null>(null);
  React.useImperativeHandle(
    ref,
    () => ({
      open: (id, lifted) => {
        if (!lifted) Keyboard.dismiss();
        setFileActions(null);
        setOpen({ id, lifted, catalog: false });
      },
    }),
    [],
  );
  const close = React.useCallback(() => setOpen(null), []);
  const openCatalog = React.useCallback(
    () => setOpen((m) => m && { ...m, lifted: false, catalog: true }),
    [],
  );
  const onLift = React.useCallback(() => {
    liftHaptic();
    Keyboard.dismiss();
  }, []);
  useFocusEffect(React.useCallback(() => close, [close]));
  const found = open
    ? viewModels.find(({ message }) => message.id === open.id)
    : undefined;
  const vm = found && !LC.isDeletedMessage(found.message) ? found : undefined;
  const actions: UseCh.MessageActionsProps | undefined = vm && {
    canCopy: !vm.privateImageInfo,
    canDelete: vm.canDelete,
    canEdit: vm.canEdit,
    canReplyOrReact: vm.canReplyOrReact,
    reactedWith: vm.reactions.filter((r) => r.reactedByMe).map((r) => r.emoji),
    onCopy: () => commands.current?.copy(vm.message),
    onDelete: () => void commands.current?.deleteMessage(vm.message),
    onEdit: () => commands.current?.edit(vm.message),
    onReact: (emoji) => commands.current?.react(vm.message, emoji),
    onReply: () => commands.current?.reply(vm.message),
    fileActions,
  };
  return (
    <>
      <UI.MessageContextMenu
        lift={lift}
        menu={
          open?.lifted && vm && actions
            ? UseCh.liftedMessageMenu(t, actions, {
                liftKey: vm.message.id,
                outgoing: vm.message.direction === "out",
                preview: renderPreview(vm),
                onOpenCatalog: openCatalog,
              })
            : null
        }
        closeLabel={t("close")}
        onLift={onLift}
        onHover={selectionHaptic}
        onClose={close}
      >
        {children}
      </UI.MessageContextMenu>
      {vm?.privateImageInfo && (
        <AttachmentActionsSource
          key={vm.message.id}
          payload={vm.privateImageInfo}
          rumorId={(vm.message.rumorId ?? "").trim() || null}
          onReady={setFileActions}
        />
      )}
      {open && !open.lifted && actions && (
        <MessageActionsSheet
          {...actions}
          catalogOpen={open.catalog}
          onOpenCatalog={openCatalog}
          onClose={close}
        />
      )}
    </>
  );
}
function MessageActionsSheet({
  catalogOpen,
  onOpenCatalog,
  onClose,
  ...props
}: UseCh.MessageActionsProps & {
  catalogOpen: boolean;
  onOpenCatalog: () => void;
  onClose: () => void;
}) {
  const { lang, t } = RMisc.useTranslation();
  const actions = UseCh.messageActions(t, props);
  const idx = useEmojiSearchIndex(catalogOpen, lang);
  const groups = React.useMemo(
    () =>
      LEmoji.REACTION_EMOJI_GROUPS.map((g) => ({
        key: g.id,
        label: t(EMOJI_KEYS[g.id]),
        icon: g.icon,
        emojis: g.emojis,
      })),
    [t],
  );
  const react = (emoji: string) => {
    props.onReact(emoji);
    onClose();
  };
  return (
    <UI.Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("chatMessageActions")}
      hideTitle
    >
      {props.canReplyOrReact &&
        (catalogOpen ? (
          <UI.EmojiCatalog
            accessibilityLabel={t("chatReactAction")}
            groups={groups}
            search={{
              label: t("chatEmojiSearch"),
              clearLabel: t("chatEmojiSearchClear"),
              emptyLabel: t("chatEmojiSearchEmpty"),
              results: (q) => (idx ? LC.searchEmojis(idx, q) : []),
            }}
            onSelect={react}
          />
        ) : (
          <UI.EmojiPicker
            accessibilityLabel={t("chatReactAction")}
            emojis={LEmoji.QUICK_REACTION_EMOJIS}
            onSelect={react}
            more={{ label: t("chatMoreEmojis"), onPress: onOpenCatalog }}
          />
        ))}
      {props.canReplyOrReact && actions.length > 0 && <UI.Divider />}
      {actions.map((a) => (
        <UI.ListRow
          key={a.label}
          testID="message-action"
          destructive={a.destructive}
          icon={a.icon}
          title={a.label}
          chevron={false}
          onPress={() => {
            a.onPress();
            onClose();
          }}
        />
      ))}
    </UI.Sheet>
  );
}
function AttachmentActionsSource(p: {
  payload: LC.PrivateImageMessagePayload;
  rumorId: string | null;
  onReady: (actions: UseCh.AttachmentActions | null) => void;
}) {
  const actions = useAttachmentActions(p.payload, p.rumorId);
  const latest = RMisc.useLatest(actions);
  const ready = actions !== null;
  const { onReady } = p;
  React.useEffect(
    () => onReady(ready ? latest.current : null),
    [latest, onReady, ready],
  );
  return null;
}
function ScrollToLatestButton(p: {
  away: UseCh.ValueStore<boolean>;
  onPress: () => void;
}) {
  const { t } = RMisc.useTranslation();
  const isAway = UseCh.useStoreValue(p.away);
  const moving = useKeyboardMoving();
  return !isAway || moving ? null : (
    <UI.Stack
      position="absolute"
      right="$lg"
      top="$none"
      y={-(UI.size.control + UI.space.md)}
      zIndex="$sticky"
    >
      <UI.IconButton
        icon="ChevronDown"
        variant="secondary"
        accessibilityLabel={t("chatScrollToLatest")}
        testID="chat-scroll-latest"
        boxShadow={UI.shadow.raised}
        onPress={p.onPress}
      />
    </UI.Stack>
  );
}
