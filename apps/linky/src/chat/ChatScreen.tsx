import { decodeNpub, parsePubkey } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { MessageId } from "@linky-fit/linksync";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import {
  bankPaymentOfferToOpen,
  mergeBankPaymentOffersIntoChatMessages,
} from "@linky-fit/linky-core/lib/bankPaymentOfferRows";
import {
  createChatMessageViewModelsBuilder,
  type ChatMessageViewModel,
} from "@linky-fit/linky-core/lib/chatMessageViewModels";
import { buildUnknownContactId } from "@linky-fit/linky-core/lib/contactIdentity";
import { isDeletedMessage } from "@linky-fit/linky-core/lib/deletedMessage";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { searchEmojis } from "@linky-fit/linky-core/lib/emojiSearch";
import type { PrivateImageMessagePayload } from "@linky-fit/linky-core/lib/privateImageMessage";
import {
  QUICK_REACTION_EMOJIS,
  REACTION_EMOJI_GROUPS,
} from "@linky-fit/linky-core/lib/reactionEmojis";
import type { CashuTokenMessageInfo } from "@linky-fit/linky-core/lib/tokenMessageInfo";
import type { ContactsNavigate } from "@linky-fit/linky-core/react/contacts/contactsDestination";
import { useChatContactById } from "@linky-fit/linky-core/react/contacts/useChatContact";
import {
  useOpenContactPay,
  useOpenNpubMessageContact,
  useUnknownSenderActions,
} from "@linky-fit/linky-core/react/contacts/useContactActions";
import {
  useDisplayContacts,
  useNpubMessageContactInfo,
  type ChatSelectedContact,
} from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useNpubMessageContacts } from "@linky-fit/linky-core/react/contacts/useNpubMessageContacts";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import {
  useDisplayAmounts,
  useDisplayCurrencyCycle,
} from "@linky-fit/linky-core/react/displayAmounts";
import { useEmojiSearchIndex } from "@linky-fit/linky-core/react/messages/useEmojiSearchIndex";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useMintIcons } from "@linky-fit/linky-core/react/wallet/useMintInfo";
import { useReceivedSatByRequestId } from "@linky-fit/linky-core/react/wallet/useReceivedSatByRequestId";
import {
  useCashuTokenMessageInfoOf,
  useWalletBalanceOf,
  useWalletInventory,
} from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { unknownNamesAtom } from "@linky-fit/linky-core/state/contacts/chatContacts";
import {
  contactsAtom,
  contactsLoadedAtom,
} from "@linky-fit/linky-core/state/contacts/readModel";
import { bankPaymentOfferMessagesAtom } from "@linky-fit/linky-core/state/messages/bankOffers";
import {
  chatMessagesAtom,
  messagesLoadedAtom,
  reactionsByMessageIdAtom,
} from "@linky-fit/linky-core/state/messages/readModel";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { payWithCashuEnabledAtom } from "@linky-fit/linky-core/state/wallet/prefs";
import { FEEDBACK_CONTACT_NPUB } from "@linky-fit/linky-core/utils/constants";
import type { MintIcon } from "@linky-fit/linky-core/utils/mint";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import {
  Avatar,
  Button,
  Dialog,
  Divider,
  EmojiCatalog,
  EmojiPicker,
  EmptyState,
  IconButton,
  ListRow,
  LoadingState,
  MessageContextMenu,
  NearbyBanner,
  Notice,
  Pressable,
  Row,
  shadow,
  Sheet,
  size,
  space,
  Stack,
  Text,
  useMessageLift,
  useTourTarget,
  VirtualList,
  type MessageLift,
  type VirtualListHandle,
} from "@linky-fit/ui";
import { Redirect, useFocusEffect } from "expo-router";
import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { Keyboard, Platform, type ScrollViewProps } from "react-native";
import { useDerivedValue } from "react-native-reanimated";
import { useNearbyContact } from "../beacon/useBeacon";
import { useDiagnosticsState } from "../diagnostics/useDiagnosticsState";
import { useAttachmentActions } from "../files/useAttachmentActions";
import { AppScreen } from "../navigation/AppScreen";
import { ChatColumn, ChatScrollView } from "../navigation/keyboard";
import { useKeyboardMoving } from "../navigation/keyboardMotion";
import {
  openTab,
  useCurrentRoute,
  useNavigate,
  useRoute,
  useRouteItem,
  useTabsAtBottom,
} from "../navigation/navigate";
import { routePath, type RouteOf } from "../navigation/routes";
import { bankPaymentOfferStorage } from "../platform/bankPaymentOfferStorage";
import { liftHaptic, selectionHaptic } from "../platform/haptics";
import { useWalletCommands } from "../wallet/useWalletCommands";
import { ChatComposer, type ChatCommands } from "./ChatComposer";
import { ChatMessageRow, type ChatRowActions } from "./ChatMessageRow";
import type { NpubMessageContactInfo } from "./MessagePills";
import { useObserveOpenChat } from "./openChat";
import {
  createMessageIdSet,
  createValueStore,
  liftedMessageMenu,
  messageActions,
  useStoreValue,
  type AttachmentActions,
  type MessageActionsProps,
  type ValueStore,
} from "./useChatActions";

const PAGE_SIZE = 60;
const idOf = (id: string) => id;
const keyOfRow = (vm: ChatMessageViewModel) => vm.message.id;
const noToken = (): CashuTokenMessageInfo | null => null;
const noContact = (): NpubMessageContactInfo | null => null;
const NO_MINT: MintIcon = {
  failed: false,
  host: null,
  origin: null,
  url: null,
};
const noMint = (): MintIcon => NO_MINT;
const plainAmt = (n: number): string => String(n);
const NEARBY = {
  nearby: "nearby",
  buy: "nearbyBuys",
  sell: "nearbySells",
} as const;
const EMOJI_GROUP_KEYS: Record<
  (typeof REACTION_EMOJI_GROUPS)[number]["id"],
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
  const { t } = useTranslation();
  const route = useRoute("chat");
  const contacts = useAtomValue(contactsAtom);
  const contactsLoaded = useAtomValue(contactsLoadedAtom);
  const messagesLoaded = useAtomValue(messagesLoadedAtom);
  const unknownNames = useAtomValue(unknownNamesAtom);
  const { unknownContacts } = useDisplayContacts();
  const knownIds = useMemo(() => {
    if (!contactsLoaded || !messagesLoaded) return null;
    const opened = Object.keys(unknownNames).flatMap((n) => {
      const id = buildUnknownContactId(decodeNpub(n));
      return id ? [id] : [];
    });
    return [
      ...contacts.map((c) => String(c.id)),
      ...unknownContacts.map((c) => String(c.id)),
      ...opened,
    ];
  }, [contacts, contactsLoaded, messagesLoaded, unknownContacts, unknownNames]);
  const chat = useRouteItem("chat", "id", knownIds, idOf);
  useDiagnosticsState("ui.chat", { state: chat._tag });
  if (route === null || chat._tag === "NotFound")
    return <Redirect href={routePath({ kind: "contacts" })} />;
  if (chat._tag === "Loading")
    return (
      <AppScreen route={route} fill>
        <LoadingState label={t("loading")} />
      </AppScreen>
    );
  return <Conversation key={chat.value} route={route} chatId={chat.value} />;
}

function Conversation({
  route,
  chatId,
}: {
  readonly route: RouteOf<"chat">;
  readonly chatId: string;
}) {
  const { t } = useTranslation();
  const contact = useChatContactById(chatId);
  const onViewable = useObserveOpenChat(chatId);
  if (contact === null)
    return (
      <AppScreen route={route} fill>
        <EmptyState title={t("contactNotFound")} />
      </AppScreen>
    );
  return (
    <ConversationBody
      route={route}
      chatId={chatId}
      contact={contact}
      onViewable={onViewable}
    />
  );
}

function ConversationBody({
  route,
  chatId,
  contact,
  onViewable,
}: {
  readonly route: RouteOf<"chat">;
  readonly chatId: string;
  readonly contact: ChatSelectedContact;
  readonly onViewable: (keys: ReadonlyArray<string>) => void;
}) {
  const { lang, t } = useTranslation();
  const { push, replace } = useNavigate();
  const tabsAtBottom = useTabsAtBottom();
  const { formatDisplayedAmountText: fmtAmt } = useDisplayAmounts();
  const { allowedDisplayCurrencies, cycleDisplayCurrency } =
    useDisplayCurrencyCycle();
  const { getMintIconUrl, markMintIconFailed } = useMintIcons();
  const inv = useWalletInventory();
  const { config } = useAtomValue(platformAtom);
  const wBal = useWalletBalanceOf(inv, config.mainMintUrl);
  const balance = inv.loaded ? wBal : null;
  const tokenInfo = useCashuTokenMessageInfoOf(inv);
  const contactInfo = useNpubMessageContactInfo();
  const receivedByReq = useReceivedSatByRequestId();
  const reactions = useAtomValue(reactionsByMessageIdAtom);
  const chatMessages = useAtomValue(chatMessagesAtom(chatId));
  useDiagnosticsState("ui.conversation", { messages: chatMessages.length });
  const offerMsgs = useAtomValue(bankPaymentOfferMessagesAtom);
  const conversation = useMemo(() => {
    const offers = offerMsgs.filter((m) => m.contactId === chatId);
    return offers.length === 0
      ? chatMessages
      : mergeBankPaymentOffersIntoChatMessages(chatMessages, offers);
  }, [offerMsgs, chatId, chatMessages]);
  const ownPubkey = useAtomValue(currentPubkeyAtom);
  const payWithCashu = useAtomValue(payWithCashuEnabledAtom);
  const walletCmds = useWalletCommands();
  const contacts = useAtomValue(contactsAtom);
  const pictures = useNostrPictureByNpub();
  const editTarget = useTourTarget("contact-edit");

  const list = useRef<VirtualListHandle>(null);
  const commands = useRef<ChatCommands>(null);
  const menu = useRef<{ readonly open: (id: string, lifted: boolean) => void }>(
    null,
  );
  const lift = useMessageLift();
  const menuShown = useDerivedValue(
    () => lift.active.get() && lift.progress.get() > 0,
  );
  const [shownIds] = useState(createMessageIdSet);
  const [away] = useState(() => createValueStore(false));
  const [buildVMs] = useState(createChatMessageViewModelsBuilder);
  const setFrameOffset = useCallback(
    (top: number) => lift.frameOffsetY.set(-top),
    [lift],
  );
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [confirmBlock, setConfirmBlock] = useState(false);

  const navigate = useCallback<ContactsNavigate>(
    (d) => {
      if (d.kind === "contacts" || d.kind === "profile")
        openTab(d.kind, tabsAtBottom);
      else if (d.kind === "chat") replace(d);
      else push(d);
    },
    [push, replace, tabsAtBottom],
  );
  const openPay = useOpenContactPay(navigate);
  const openNpub = useOpenNpubMessageContact(navigate);
  const { addNpubMessageContacts, contactsGroupAssignment: groupAssign } =
    useNpubMessageContacts();
  const { addUnknownContactFromChat, blockUnknownContactFromChat } =
    useUnknownSenderActions(contact, navigate);

  const scrollLatest = useCallback(
    () => list.current?.scrollToStart({ animated: false }),
    [],
  );
  const scrollStart = useCallback(() => list.current?.scrollToStart(), []);
  const observeKeys = useCallback(
    (keys: ReadonlyArray<string>) => {
      onViewable(keys);
      shownIds.add(keys);
    },
    [onViewable, shownIds],
  );
  const [unreadAfterSec] = useState(
    () => contacts.find((c) => c.id === chatId)?.chatLastSeenAtSec ?? 0,
  );

  const npub = normalizeNpubIdentifier(contact.npub ?? "");
  const isUnknown = contact.isUnknownContact === true;
  const ln = (contact.lnAddress ?? "").trim();
  const busy = balance?.cashuIsBusy ?? false;
  const viewModels = useMemo(
    () =>
      buildVMs({
        bankPaymentOfferMessages: offerMsgs,
        cashuBalanceAfterMelt: balance?.cashuBalanceAfterMelt ?? 0,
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
      balance?.cashuBalanceAfterMelt,
      offerMsgs,
      buildVMs,
      busy,
      contact.chatPeerSeenAtSec,
      contact.chatPeerSeenSinceSec,
      conversation,
      fmtAmt,
      lang,
      ownPubkey,
      reactions,
      receivedByReq,
      t,
      visibleCount,
    ],
  );
  const firstUnreadId = useMemo(
    () =>
      unreadAfterSec > 0
        ? (chatMessages.find(
            (m) =>
              m.direction === "in" && (m.createdAtSec || 0) > unreadAfterSec,
          )?.id ?? null)
        : null,
    [chatMessages, unreadAfterSec],
  );
  const rows = useMemo(() => [...viewModels].reverse(), [viewModels]);

  const canCycle = allowedDisplayCurrencies.length > 1;
  const latest = useLatest({
    openNpub,
    addNpubMessageContacts,
    cycleDisplayCurrency,
    markMintIconFailed,
    walletCmds,
    push,
  });
  const rowActions = useMemo<ChatRowActions>(
    () => ({
      onOpenActions: (m, lifted) => menu.current?.open(m.id, lifted),
      onReact: (m, emoji) => commands.current?.react(m, emoji),
      onReply: (m) => commands.current?.reply(m),
      onOpenNpubContact: (n) => latest.current.openNpub(n),
      onAddNpubContacts: (ns, mid) =>
        latest.current.addNpubMessageContacts(ns, mid),
      onCycleDisplayUnit: canCycle
        ? () => latest.current.cycleDisplayCurrency()
        : undefined,
      onMintIconError: (url) => latest.current.markMintIconFailed(url),
      onPayPaymentRequest: (m, req) =>
        void latest.current.walletCmds?.().payChatPaymentRequest(m, req),
      onDeclinePaymentRequest: (m) =>
        void commands.current?.declinePaymentRequest(m),
      onOpenBankPaymentOffer: (m, offer) => {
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
      onSettleBankPaymentOffer: async (m) => {
        await latest.current.walletCmds?.().settleBankPaymentOffer(m);
      },
      onOpenSharedListing: (m, { author, listing }) => {
        const mid = MessageId.fromUnknown(m.id);
        latest.current.push(
          mid.ok
            ? {
                kind: "sharedListing",
                id: { author, listingId: listing.id },
                messageId: mid.value,
              }
            : { kind: "listing", id: { author, listingId: listing.id } },
        );
      },
    }),
    [canCycle, latest],
  );

  const onTop = useCurrentRoute()?.kind === "chat";
  useEffect(() => {
    if (isUnknown || !onTop) return;
    const oid = bankPaymentOfferToOpen(offerMsgs, chatId, nowSeconds(), (id) =>
      bankPaymentOfferStorage.isBankPaymentOfferMinimized(chatId, id),
    );
    if (oid) push({ kind: "bankPaymentOffer", id: chatId, offerId: oid });
  }, [offerMsgs, chatId, isUnknown, onTop, push]);

  const savedId = isUnknown ? null : contacts.find((c) => c.id === chatId)?.id;
  const hasRecipient = Boolean(npub || (contact.unknownPubkeyHex ?? "").trim());
  const canPay = !isUnknown && (Boolean(ln) || (payWithCashu && Boolean(npub)));
  const canStartPay = Boolean(ln || npub) && (balance?.cashuBalance ?? 0) > 0;
  const payment = useMemo(
    () => ({
      canPay,
      canRequest: !isUnknown && hasRecipient,
      canStartPay,
      busy,
      isFeedbackContact: npub === FEEDBACK_CONTACT_NPUB,
      pay: () => openPay(chatId, true),
      request: () => openPay(chatId, true, "request"),
    }),
    [canPay, canStartPay, busy, chatId, hasRecipient, isUnknown, npub, openPay],
  );

  const convLen = conversation.length;
  const onEnd = useCallback(
    () => setVisibleCount((c) => (c < convLen ? c + PAGE_SIZE : c)),
    [convLen],
  );
  const emptyList = useMemo(() => <EmptyState title={t("chatEmpty")} />, [t]);
  const settleDisabled = balance?.cashuIsBusy ?? true;
  const renderRow = useCallback(
    (vm: ChatMessageViewModel, preview = false) => {
      const amounts =
        vm.hasCashuText ||
        vm.paymentRequestInfo !== null ||
        vm.bankPaymentOfferInfo !== null;
      return (
        <ChatMessageRow
          viewModel={vm}
          firstUnread={vm.message.id === firstUnreadId}
          t={t}
          formatDisplayedAmountText={amounts ? fmtAmt : plainAmt}
          getCashuTokenMessageInfo={vm.hasCashuText ? tokenInfo : noToken}
          getMintIconUrl={vm.hasCashuText ? getMintIconUrl : noMint}
          getNpubMessageContactInfo={vm.hasNpubText ? contactInfo : noContact}
          canOpenBankPaymentOfferDetails={!isUnknown}
          settleBankPaymentOfferDisabled={
            vm.bankPaymentOfferInfo !== null && settleDisabled
          }
          payPaymentRequestBusy={vm.paymentRequestInfo !== null && busy}
          actions={rowActions}
          contactsGroupAssignment={
            groupAssign?.messageId === vm.message.id ? groupAssign : null
          }
          shownIds={shownIds}
          preview={preview}
        />
      );
    },
    [
      busy,
      groupAssign,
      firstUnreadId,
      fmtAmt,
      tokenInfo,
      getMintIconUrl,
      contactInfo,
      isUnknown,
      rowActions,
      settleDisabled,
      shownIds,
      t,
    ],
  );
  const renderPreview = useCallback(
    (vm: ChatMessageViewModel) => renderRow(vm, true),
    [renderRow],
  );
  const renderScroll = useCallback(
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
          <Pressable
            gap="$sm"
            flexShrink={1}
            testID="open-contact"
            aria-label={savedId ? t("contact") : t("messagesTitle")}
            disabled={!savedId}
            onPress={() => savedId && push({ kind: "contact", id: savedId })}
          >
            <Avatar
              name={name}
              uri={contactPictureUrl(npub ?? "", pictures) ?? undefined}
              size="sm"
            />
            <Text variant="title" color="$colorStrong" numberOfLines={1}>
              {name || t("messagesTitle")}
            </Text>
          </Pressable>
        }
        trailing={
          savedId ? (
            <IconButton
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
        <Stack testID="chat-panel" flex={1} minHeight={0} gap="$none">
          <ChatNearbyBanner npub={npub || null} />
          {isUnknown ? (
            <Stack paddingHorizontal="$xl" paddingTop="$sm">
              <Notice
                tone="accent"
                icon="Info"
                title={t("chatUnknownContactWarning")}
                description={
                  <Row gap="$sm" paddingTop="$xs">
                    <Button
                      flex={1}
                      testID="chat-unknown-add"
                      onPress={() => void addUnknownContactFromChat()}
                    >
                      {t("addContact")}
                    </Button>
                    <Button
                      flex={1}
                      variant="secondary"
                      testID="chat-unknown-block"
                      onPress={() => setConfirmBlock(true)}
                    >
                      {t("blockContact")}
                    </Button>
                  </Row>
                }
              />
            </Stack>
          ) : null}
          {!hasRecipient ? (
            <Stack paddingHorizontal="$xl" paddingTop="$sm">
              <Notice tone="accent" title={t("chatMissingContactNpub")} />
            </Stack>
          ) : null}
          <ChatColumn
            list={
              <Stack flex={1} minHeight={0} position="relative">
                <VirtualList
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
              </Stack>
            }
            composer={
              <>
                <ScrollToLatestButton away={away} onPress={scrollStart} />
                <ChatComposer
                  chatId={chatId}
                  contact={contact}
                  chatMessages={chatMessages}
                  hasRecipient={hasRecipient}
                  formatDisplayedAmountText={fmtAmt}
                  onSent={scrollLatest}
                  commandsRef={commands}
                  payment={payment}
                  getCashuTokenMessageInfo={tokenInfo}
                  getMintIconUrl={getMintIconUrl}
                  getNpubMessageContactInfo={contactInfo}
                />
              </>
            }
          />
        </Stack>
        <Dialog
          open={confirmBlock}
          onOpenChange={setConfirmBlock}
          title={t("chatUnknownContactBlockConfirm")}
          actions={
            <>
              <Button
                variant="danger"
                testID="chat-unknown-block-confirm"
                onPress={() => {
                  setConfirmBlock(false);
                  commands.current?.clearDraft();
                  void blockUnknownContactFromChat();
                }}
              >
                {t("blockContact")}
              </Button>
              <Button
                variant="secondary"
                onPress={() => setConfirmBlock(false)}
              >
                {t("cancel")}
              </Button>
            </>
          }
        />
      </AppScreen>
    </ChatMessageMenuHost>
  );
}

const ChatNearbyBanner = memo(function ChatNearbyBanner({
  npub,
}: {
  readonly npub: string | null;
}) {
  const { t } = useTranslation();
  const state = useNearbyContact(npub ? parsePubkey(npub) : null);
  return state ? <NearbyBanner label={t(NEARBY[state])} /> : null;
});

function ChatMessageMenuHost({
  ref,
  lift,
  viewModels,
  commands,
  renderPreview,
  children,
}: {
  readonly ref: Ref<{ readonly open: (id: string, lifted: boolean) => void }>;
  readonly lift: MessageLift;
  readonly viewModels: ReadonlyArray<ChatMessageViewModel>;
  readonly commands: RefObject<ChatCommands | null>;
  readonly renderPreview: (vm: ChatMessageViewModel) => ReactElement;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<{
    readonly id: string;
    readonly lifted: boolean;
    readonly catalog: boolean;
  } | null>(null);
  const [fileActions, setFileActions] = useState<AttachmentActions | null>(
    null,
  );
  useImperativeHandle(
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
  const close = useCallback(() => setOpen(null), []);
  const openCatalog = useCallback(
    () => setOpen((m) => m && { ...m, lifted: false, catalog: true }),
    [],
  );
  const onLift = useCallback(() => {
    liftHaptic();
    Keyboard.dismiss();
  }, []);
  useFocusEffect(useCallback(() => close, [close]));

  const found = open
    ? viewModels.find(({ message }) => message.id === open.id)
    : undefined;
  const vm = found && !isDeletedMessage(found.message) ? found : undefined;
  const actions: MessageActionsProps | undefined = vm && {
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
      <MessageContextMenu
        lift={lift}
        menu={
          open?.lifted && vm && actions
            ? liftedMessageMenu(t, actions, {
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
      </MessageContextMenu>
      {vm?.privateImageInfo ? (
        <AttachmentActionsSource
          key={vm.message.id}
          payload={vm.privateImageInfo}
          rumorId={(vm.message.rumorId ?? "").trim() || null}
          onReady={setFileActions}
        />
      ) : null}
      {open && !open.lifted && actions ? (
        <MessageActionsSheet
          {...actions}
          catalogOpen={open.catalog}
          onOpenCatalog={openCatalog}
          onClose={close}
        />
      ) : null}
    </>
  );
}

function MessageActionsSheet({
  catalogOpen,
  onOpenCatalog,
  onClose,
  ...props
}: MessageActionsProps & {
  readonly catalogOpen: boolean;
  readonly onOpenCatalog: () => void;
  readonly onClose: () => void;
}) {
  const { lang, t } = useTranslation();
  const actions = messageActions(t, props);
  const idx = useEmojiSearchIndex(catalogOpen, lang);
  const groups = useMemo(
    () =>
      REACTION_EMOJI_GROUPS.map((g) => ({
        key: g.id,
        label: t(EMOJI_GROUP_KEYS[g.id]),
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
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("chatMessageActions")}
      hideTitle
    >
      {props.canReplyOrReact ? (
        catalogOpen ? (
          <EmojiCatalog
            accessibilityLabel={t("chatReactAction")}
            groups={groups}
            search={{
              label: t("chatEmojiSearch"),
              clearLabel: t("chatEmojiSearchClear"),
              emptyLabel: t("chatEmojiSearchEmpty"),
              results: (q) => (idx ? searchEmojis(idx, q) : []),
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
      {props.canReplyOrReact && actions.length > 0 ? <Divider /> : null}
      {actions.map((a) => (
        <ListRow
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
    </Sheet>
  );
}

function AttachmentActionsSource({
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
  const ready = actions !== null;
  useEffect(() => {
    onReady(ready ? latest.current : null);
  }, [latest, onReady, ready]);
  return null;
}

function ScrollToLatestButton({
  away,
  onPress,
}: {
  readonly away: ValueStore<boolean>;
  readonly onPress: () => void;
}) {
  const { t } = useTranslation();
  const isAway = useStoreValue(away);
  const keyboardMoving = useKeyboardMoving();
  if (!isAway || keyboardMoving) return null;
  return (
    <Stack
      position="absolute"
      right="$lg"
      top="$none"
      y={-(size.control + space.md)}
      zIndex="$sticky"
    >
      <IconButton
        icon="ChevronDown"
        variant="secondary"
        accessibilityLabel={t("chatScrollToLatest")}
        testID="chat-scroll-latest"
        boxShadow={shadow.raised}
        onPress={onPress}
      />
    </Stack>
  );
}
