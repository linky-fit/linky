import { decodeNpub } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { formatChatMessagePreviewText } from "@linky-fit/linky-core/lib/chatMessageDisplay";
import {
  buildChatMessageViewModels,
  type ChatMessageViewModel,
} from "@linky-fit/linky-core/lib/chatMessageViewModels";
import { buildUnknownContactId } from "@linky-fit/linky-core/lib/contactIdentity";
import {
  bankPaymentOfferToOpen,
  mergeBankPaymentOffersIntoChatMessages,
} from "@linky-fit/linky-core/lib/bankPaymentOfferRows";
import { isDeletedMessage } from "@linky-fit/linky-core/lib/deletedMessage";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import type { ContactsNavigate } from "@linky-fit/linky-core/react/contacts/contactsDestination";
import {
  useOpenContactPay,
  useOpenNpubMessageContact,
  useUnknownSenderActions,
} from "@linky-fit/linky-core/react/contacts/useContactActions";
import { useChatContactById } from "@linky-fit/linky-core/react/contacts/useChatContact";
import {
  useDisplayContacts,
  useMentionContacts,
  useNpubMessageContactInfo,
  type ChatSelectedContact,
} from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useMentionListings } from "@linky-fit/linky-core/react/collaboration/useCollaboration";
import { MessageId } from "@linky-fit/linksync";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import {
  useDisplayAmounts,
  useDisplayCurrencyCycle,
} from "@linky-fit/linky-core/react/displayAmounts";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useCashuTokenMessageInfo } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { useMintIcons } from "@linky-fit/linky-core/react/wallet/useMintInfo";
import { useReceivedSatByRequestId } from "@linky-fit/linky-core/react/wallet/useReceivedSatByRequestId";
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
import {
  currentNpubAtom,
  currentPubkeyAtom,
} from "@linky-fit/linky-core/state/session/session";
import { payWithCashuEnabledAtom } from "@linky-fit/linky-core/state/wallet/prefs";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { FEEDBACK_CONTACT_NPUB } from "@linky-fit/linky-core/utils/constants";
import {
  formatChatDayLabel,
  normalizeLocale,
} from "@linky-fit/linky-core/utils/formatting";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import {
  Avatar,
  Button,
  Dialog,
  EmptyState,
  IconButton,
  LoadingState,
  Notice,
  Pressable,
  Row,
  shadow,
  size,
  space,
  Stack,
  Text,
  VirtualList,
  type MessageInputHandle,
  type VirtualListHandle,
  useTourTarget,
  type MeasureMessageContextMenuAnchor,
  type MessageContextMenuAnchor,
} from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { Keyboard, Platform, type ScrollViewProps } from "react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChatNearbyBanner } from "./ChatNearbyBanner";
import { AppScreen } from "../navigation/AppScreen";
import { ChatScrollView, KeyboardSticky } from "../navigation/keyboard";
import {
  useKeyboardMoving,
  useKeyboardRevealSync,
} from "../navigation/keyboardMotion";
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
import { useWalletCommands } from "../wallet/useWalletCommands";
import { useLoadedBalance } from "../wallet/useBalance";
import { ChatComposer } from "./ChatComposer";
import { ChatMessageRow, type ChatRowActions } from "./ChatMessageRow";
import { useNpubMessageContacts } from "@linky-fit/linky-core/react/contacts/useNpubMessageContacts";
import {
  AttachmentMessageActions,
  MessageActions,
  type MessageActionsProps,
} from "./MessageActions";
import { useDiagnosticsState } from "../diagnostics/useDiagnosticsState";
import { useObserveOpenChat } from "./openChat";
import { useChatActions } from "./useChatActions";
import { usePickFiles } from "../files/usePickFiles";
import { stageBrowserFile } from "../platform/pickedFiles";

/** Messages added to the list each time it scrolls near its oldest one. */
const PAGE_SIZE = 60;

const chatIdOf = (id: string) => id;
const keyOfRow = (viewModel: ChatMessageViewModel) => viewModel.message.id;

/** The conversation ids the device knows: saved contacts, unknown senders and peers opened from a search. */
const useKnownChatIds = (): ReadonlyArray<string> | null => {
  const contacts = useAtomValue(contactsAtom);
  const contactsLoaded = useAtomValue(contactsLoadedAtom);
  const messagesLoaded = useAtomValue(messagesLoadedAtom);
  const unknownNames = useAtomValue(unknownNamesAtom);
  const { unknownContacts } = useDisplayContacts();
  return useMemo(() => {
    if (!contactsLoaded || !messagesLoaded) return null;
    const opened = Object.keys(unknownNames).flatMap((npub) => {
      const id = buildUnknownContactId(decodeNpub(npub));
      return id ? [id] : [];
    });
    return [
      ...contacts.map((contact) => String(contact.id)),
      ...unknownContacts.map((contact) => String(contact.id)),
      ...opened,
    ];
  }, [contacts, contactsLoaded, messagesLoaded, unknownContacts, unknownNames]);
};

/** A conversation with a contact or an unknown sender. */
export function ChatScreen() {
  const { t } = useTranslation();
  const route = useRoute("chat");
  const chat = useRouteItem("chat", "id", useKnownChatIds(), chatIdOf);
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
  const onViewableKeysChange = useObserveOpenChat(chatId);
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
      onViewableKeysChange={onViewableKeysChange}
    />
  );
}

function ConversationBody({
  route,
  chatId,
  contact,
  onViewableKeysChange,
}: {
  readonly route: RouteOf<"chat">;
  readonly chatId: string;
  readonly contact: ChatSelectedContact;
  readonly onViewableKeysChange: (keys: ReadonlyArray<string>) => void;
}) {
  const editTarget = useTourTarget("contact-edit");
  const { lang, t } = useTranslation();
  const { push, replace } = useNavigate();
  const tabsAtBottom = useTabsAtBottom();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { allowedDisplayCurrencies, cycleDisplayCurrency } =
    useDisplayCurrencyCycle();
  const { getMintIconUrl, markMintIconFailed } = useMintIcons();
  const getCashuTokenMessageInfo = useCashuTokenMessageInfo();
  const getNpubMessageContactInfo = useNpubMessageContactInfo();
  const mentionContacts = useMentionContacts();
  const mentionListings = useMentionListings();
  const receivedSatByRequestId = useReceivedSatByRequestId();
  const reactionsByMessageId = useAtomValue(reactionsByMessageIdAtom);
  const chatMessages = useAtomValue(chatMessagesAtom(chatId));
  useDiagnosticsState("ui.conversation", { messages: chatMessages.length });
  const bankPaymentOfferMessages = useAtomValue(bankPaymentOfferMessagesAtom);
  const conversation = useMemo(() => {
    const offers = bankPaymentOfferMessages.filter(
      (message) => message.contactId === chatId,
    );
    return offers.length === 0
      ? chatMessages
      : mergeBankPaymentOffersIntoChatMessages(chatMessages, offers);
  }, [bankPaymentOfferMessages, chatId, chatMessages]);
  const ownPubkey = useAtomValue(currentPubkeyAtom);
  const ownNpub = useAtomValue(currentNpubAtom);
  const payWithCashuEnabled = useAtomValue(payWithCashuEnabledAtom);
  const balance = useLoadedBalance();
  const walletCommands = useWalletCommands();
  const contacts = useAtomValue(contactsAtom);
  const list = useRef<VirtualListHandle>(null);
  const composerInput = useRef<MessageInputHandle>(null);
  const androidInsetTop = useRef(0);
  const [swipeActive, setSwipeActive] = useState(false);
  const { progress: headerOpenProgress, arm: armHeaderReveal } =
    useKeyboardRevealSync();
  const handleContentInsetTopChange = useCallback((top: number) => {
    androidInsetTop.current = top;
  }, []);
  const renderChatScrollView = useCallback(
    (props: ScrollViewProps) => (
      <ChatScrollView
        {...props}
        onContentInsetTopChange={handleContentInsetTopChange}
        swipeActive={swipeActive}
      />
    ),
    [handleContentInsetTopChange, swipeActive],
  );
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [away, setAway] = useState(false);
  // Android reports the keyboard's padding as scroll while it animates, which reads as scrolled away.
  const keyboardMoving = useKeyboardMoving();
  const [actionsFor, setActionsFor] = useState<{
    readonly viewModel: ChatMessageViewModel;
    /** Where the long-pressed message sat, while its lifted menu is up. */
    readonly anchor: MessageContextMenuAnchor | null;
    /** Re-measures the message right before closing, in case keyboard dismissal moved it. */
    readonly measureReturnAnchor?: MeasureMessageContextMenuAnchor | undefined;
    /** The lifted copy covers the message, which leaves its own place. */
    readonly covered: boolean;
    readonly catalogOpen: boolean;
  } | null>(null);
  const [confirmBlock, setConfirmBlock] = useState(false);

  const navigate = useCallback<ContactsNavigate>(
    (destination) => {
      switch (destination.kind) {
        case "contacts":
        case "profile":
          openTab(destination.kind, tabsAtBottom);
          return;
        case "chat":
          replace(destination);
          return;
        default:
          push(destination);
      }
    },
    [push, replace, tabsAtBottom],
  );
  const openContactPay = useOpenContactPay(navigate);
  const openNpubContact = useOpenNpubMessageContact(navigate);
  const { addNpubMessageContacts, contactsGroupAssignment } =
    useNpubMessageContacts();
  const { addUnknownContactFromChat, blockUnknownContactFromChat } =
    useUnknownSenderActions(contact, navigate);

  const scrollToLatest = useCallback(
    () => list.current?.scrollToStart({ animated: false }),
    [],
  );
  const actions = useChatActions(chatId, contact, chatMessages, scrollToLatest);
  const { composer } = actions;
  const [shownIds, setShownIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const observeViewableKeys = useCallback(
    (keys: ReadonlyArray<string>) => {
      onViewableKeysChange(keys);
      setShownIds((shown) =>
        keys.every((key) => shown.has(key))
          ? shown
          : new Set([...shown, ...keys]),
      );
    },
    [onViewableKeysChange],
  );
  const pickAttachments = usePickFiles(
    { title: t("chatImageAttach"), multiple: true, accept: "imagesAndPdf" },
    actions.attachments.add,
  );

  // The cursor as the conversation opened, so the divider stays where the unread messages began.
  const [unreadAfterSec] = useState(
    () =>
      contacts.find((candidate) => candidate.id === chatId)
        ?.chatLastSeenAtSec ?? 0,
  );

  const npub = normalizeNpubIdentifier(contact.npub ?? "");
  const hasUnknownPubkey = Boolean((contact.unknownPubkeyHex ?? "").trim());
  const isUnknown = contact.isUnknownContact === true;
  const ln = (contact.lnAddress ?? "").trim();
  const cashuBalance = balance?.cashuBalance ?? 0;
  const viewModels = useMemo(
    () =>
      buildChatMessageViewModels({
        bankPaymentOfferMessages,
        cashuBalanceAfterMelt: balance?.cashuBalanceAfterMelt ?? 0,
        cashuIsBusy: balance?.cashuIsBusy ?? false,
        chatMessages: conversation,
        chatOwnPubkeyHex: ownPubkey,
        formatDisplayedAmountText,
        peerSeenSinceSec: contact.chatPeerSeenSinceSec ?? 0,
        peerSeenUpToSec: contact.chatPeerSeenAtSec ?? 0,
        reactionsByMessageId,
        receivedSatByRequestId,
        t,
        tailCount: visibleCount,
      }),
    [
      balance?.cashuBalanceAfterMelt,
      balance?.cashuIsBusy,
      bankPaymentOfferMessages,
      contact.chatPeerSeenAtSec,
      conversation,
      contact.chatPeerSeenSinceSec,
      formatDisplayedAmountText,
      ownPubkey,
      reactionsByMessageId,
      receivedSatByRequestId,
      t,
      visibleCount,
    ],
  );
  const firstUnreadId = useMemo(
    () =>
      unreadAfterSec > 0
        ? (chatMessages.find(
            (message) =>
              message.direction === "in" &&
              (message.createdAtSec || 0) > unreadAfterSec,
          )?.id ?? null)
        : null,
    [chatMessages, unreadAfterSec],
  );
  const rows = useMemo(() => [...viewModels].reverse(), [viewModels]);

  const locale = normalizeLocale(lang);
  const dayLabel = useCallback(
    (ms: number) => formatChatDayLabel(ms, lang, t),
    [lang, t],
  );
  const canCycleUnit = allowedDisplayCurrencies.length > 1;
  const startReply = useCallback(
    (message: LocalNostrMessage) => {
      armHeaderReveal();
      composerInput.current?.focus();
      composer.onReplyToChatMessage(message);
    },
    [armHeaderReveal, composer],
  );
  const startEdit = useCallback(
    (message: LocalNostrMessage) => {
      armHeaderReveal();
      composerInput.current?.focus();
      composer.onEditChatMessage(message);
    },
    [armHeaderReveal, composer],
  );
  // Rows keep one set of actions, so a row re-renders only when what it shows changes.
  const latest = useLatest({
    viewModels,
    react: actions.react,
    reply: startReply,
    decline: actions.declinePaymentRequest,
    openNpubContact,
    addNpubMessageContacts,
    cycleDisplayCurrency,
    markMintIconFailed,
    walletCommands,
    push,
  });
  const rowActions = useMemo<ChatRowActions>(
    () => ({
      onOpenActions: (message: LocalNostrMessage, anchor, measureReturn) => {
        const viewModel = latest.current.viewModels.find(
          (candidate) => candidate.message.id === message.id,
        );
        if (!viewModel) return;
        // On Android, KeyboardChatScrollView shifts the inverted list via native translationY outside measureInWindow; subtract its live inset so the lifted preview matches the bubble's visual position.
        const adjustAnchor = (
          raw: MessageContextMenuAnchor | null | undefined,
        ): MessageContextMenuAnchor | null =>
          raw
            ? Platform.OS === "android"
              ? { ...raw, y: raw.y - androidInsetTop.current }
              : raw
            : null;
        // For the bottom sheet, dismiss the keyboard right away; for the lifted menu, dismiss once it mounts in `cover` so the keyboard never hides ahead of the blur.
        if (!anchor) Keyboard.dismiss();
        setActionsFor({
          viewModel,
          anchor: adjustAnchor(anchor),
          measureReturnAnchor: measureReturn
            ? (callback) =>
                measureReturn((live) => callback(adjustAnchor(live)))
            : undefined,
          covered: false,
          catalogOpen: false,
        });
      },
      onReact: (message, emoji) => latest.current.react(message, emoji),
      onReply: (message) => latest.current.reply(message),
      onSwipeStart:
        Platform.OS === "ios" ? () => setSwipeActive(true) : undefined,
      onSwipeEnd:
        Platform.OS === "ios" ? () => setSwipeActive(false) : undefined,
      onOpenNpubContact: (npub) => latest.current.openNpubContact(npub),
      onAddNpubContacts: (npubs, messageId) =>
        latest.current.addNpubMessageContacts(npubs, messageId),
      onCycleDisplayUnit: canCycleUnit
        ? () => latest.current.cycleDisplayCurrency()
        : undefined,
      onMintIconError: (url) => latest.current.markMintIconFailed(url),
      onPayPaymentRequest: (message, request) =>
        void latest.current
          .walletCommands?.()
          .payChatPaymentRequest(message, request),
      onDeclinePaymentRequest: (message) =>
        void latest.current.decline(message),
      onOpenBankPaymentOffer: (message, offer) => {
        bankPaymentOfferStorage.setBankPaymentOfferMinimized(
          message.contactId,
          offer.offerId,
          false,
        );
        latest.current.push({
          kind: "bankPaymentOffer",
          id: message.contactId,
          offerId: offer.offerId,
        });
      },
      onSettleBankPaymentOffer: async (message) => {
        await latest.current.walletCommands?.().settleBankPaymentOffer(message);
      },
      onOpenSharedListing: (message, { author, listing }) => {
        const messageId = MessageId.fromUnknown(message.id);
        latest.current.push(
          messageId.ok
            ? {
                kind: "sharedListing",
                id: { author, listingId: listing.id },
                messageId: messageId.value,
              }
            : { kind: "listing", id: { author, listingId: listing.id } },
        );
      },
    }),
    [canCycleUnit, latest],
  );

  // A payer's chat opens the newest live offer still waiting for an answer, unless they closed it this run.
  const onTop = useCurrentRoute()?.kind === "chat";
  useEffect(() => {
    if (isUnknown || !onTop) return;
    const offerId = bankPaymentOfferToOpen(
      bankPaymentOfferMessages,
      chatId,
      nowSeconds(),
      (id) => bankPaymentOfferStorage.isBankPaymentOfferMinimized(chatId, id),
    );
    if (offerId) push({ kind: "bankPaymentOffer", id: chatId, offerId });
  }, [bankPaymentOfferMessages, chatId, isUnknown, onTop, push]);

  const replyPreviewText = useMemo(() => {
    const reply = composer.replyContext;
    if (reply?.replyToContent)
      return formatChatMessagePreviewText({
        content: reply.replyToContent,
        formatDisplayedAmountText,
        t,
      });
    if (!reply?.replyToId) return "";
    const replied = chatMessages.find(
      (message) => (message.rumorId ?? "").trim() === reply.replyToId,
    );
    return formatChatMessagePreviewText({
      content: replied?.content ?? "",
      deleted: replied ? isDeletedMessage(replied) : false,
      direction: replied?.direction ?? null,
      formatDisplayedAmountText,
      t,
    });
  }, [chatMessages, composer.replyContext, formatDisplayedAmountText, t]);

  const pictures = useNostrPictureByNpub();
  const name = (contact.name ?? "").trim();
  const savedId = isUnknown ? null : contacts.find((c) => c.id === chatId)?.id;
  const canPay =
    !isUnknown && (Boolean(ln) || (payWithCashuEnabled && Boolean(npub)));
  const canStartPay = Boolean(ln || npub) && cashuBalance > 0;
  const hasRecipient = Boolean(npub || hasUnknownPubkey);

  const closeActions = useCallback(() => setActionsFor(null), []);
  const openCatalog = useCallback(
    () =>
      setActionsFor(
        (open) => open && { ...open, anchor: null, catalogOpen: true },
      ),
    [],
  );
  const cover = useCallback(() => {
    Keyboard.dismiss();
    setActionsFor((open) => open && { ...open, covered: true });
  }, []);
  const uncover = useCallback(
    () => setActionsFor((open) => open && { ...open, covered: false }),
    [],
  );
  const selected = actionsFor?.viewModel ?? null;
  const liftedId =
    actionsFor?.anchor && actionsFor.covered ? selected?.message.id : undefined;
  const conversationLength = conversation.length;
  const handleEndReached = useCallback(
    () =>
      setVisibleCount((count) =>
        count < conversationLength ? count + PAGE_SIZE : count,
      ),
    [conversationLength],
  );
  const emptyList = useMemo(() => <EmptyState title={t("chatEmpty")} />, [t]);
  const cashuIsBusy = balance?.cashuIsBusy ?? false;
  const settleBankPaymentOfferDisabled = balance?.cashuIsBusy ?? true;
  const renderMessageRow = useCallback(
    (viewModel: ChatMessageViewModel, preview = false) => (
      <ChatMessageRow
        viewModel={viewModel}
        firstUnread={viewModel.message.id === firstUnreadId}
        locale={locale}
        t={t}
        formatChatDayLabel={dayLabel}
        formatDisplayedAmountText={formatDisplayedAmountText}
        getCashuTokenMessageInfo={getCashuTokenMessageInfo}
        getMintIconUrl={getMintIconUrl}
        getNpubMessageContactInfo={getNpubMessageContactInfo}
        canOpenBankPaymentOfferDetails={!isUnknown}
        settleBankPaymentOfferDisabled={settleBankPaymentOfferDisabled}
        payPaymentRequestBusy={
          viewModel.paymentRequestInfo !== null && cashuIsBusy
        }
        actions={rowActions}
        contactsGroupAssignment={
          contactsGroupAssignment?.messageId === viewModel.message.id
            ? contactsGroupAssignment
            : null
        }
        shown={shownIds.has(viewModel.message.id)}
        lifted={!preview && viewModel.message.id === liftedId}
        preview={preview}
      />
    ),
    [
      cashuIsBusy,
      contactsGroupAssignment,
      dayLabel,
      firstUnreadId,
      formatDisplayedAmountText,
      getCashuTokenMessageInfo,
      getMintIconUrl,
      getNpubMessageContactInfo,
      isUnknown,
      liftedId,
      locale,
      rowActions,
      settleBankPaymentOfferDisabled,
      shownIds,
      t,
    ],
  );

  return (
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
          onPress={() => {
            if (savedId) push({ kind: "contact", id: savedId });
          }}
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
        <Stack flex={1} minHeight={0} position="relative">
          <VirtualList
            ref={list}
            testID="chat-messages"
            inverted
            gap="xxs"
            gutter="lg"
            data={rows}
            keyOf={keyOfRow}
            renderScrollComponent={renderChatScrollView}
            onEndReached={handleEndReached}
            onAwayFromStartChange={setAway}
            onViewableKeysChange={observeViewableKeys}
            empty={emptyList}
            renderItem={renderMessageRow}
          />
        </Stack>
        <KeyboardSticky>
          {away && !keyboardMoving ? (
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
                onPress={() => list.current?.scrollToStart()}
              />
            </Stack>
          ) : null}
          <ChatComposer
            draft={composer.text}
            setDraft={composer.setText}
            sendBusy={actions.chatSendIsBusy}
            onSend={actions.send}
            canSend={
              hasRecipient &&
              !actions.chatSendIsBusy &&
              (Boolean(composer.text.trim()) ||
                ((actions.listing.attached !== null ||
                  actions.attachments.files.length > 0) &&
                  !composer.editContext))
            }
            replyContext={composer.replyContext}
            replyPreviewText={replyPreviewText}
            onCancelReply={composer.onCancelReply}
            editContext={composer.editContext}
            onCancelEdit={composer.onCancelEdit}
            mentionContacts={mentionContacts}
            ownNpub={ownNpub}
            listing={{
              attached: actions.listing.attached,
              mentionable: mentionListings,
              attach: actions.listing.attach,
              clear: actions.listing.clear,
            }}
            payment={{
              canPay,
              canRequest: !isUnknown && hasRecipient,
              canStartPay,
              busy: balance?.cashuIsBusy ?? false,
              isFeedbackContact: npub === FEEDBACK_CONTACT_NPUB,
              pay: () => openContactPay(chatId, true),
              request: () => openContactPay(chatId, true, "request"),
            }}
            attachments={{
              files: actions.attachments.files,
              canAttach: hasRecipient && !composer.editContext,
              add: pickAttachments.pick,
              remove: actions.attachments.remove,
              paste: (files) =>
                actions.attachments.add(files.map(stageBrowserFile)),
            }}
            getCashuTokenMessageInfo={getCashuTokenMessageInfo}
            getMintIconUrl={getMintIconUrl}
            getNpubMessageContactInfo={getNpubMessageContactInfo}
            inputRef={composerInput}
            headerOpenProgress={headerOpenProgress}
          />
        </KeyboardSticky>
      </Stack>
      {pickAttachments.sheet}
      {actionsFor && selected ? (
        <SelectedMessageActions
          viewModel={selected}
          lifted={
            actionsFor.anchor && {
              anchor: actionsFor.anchor,
              measureReturnAnchor: actionsFor.measureReturnAnchor,
              outgoing: selected.message.direction === "out",
              preview: renderMessageRow(selected, true),
            }
          }
          catalogOpen={actionsFor.catalogOpen}
          onOpenCatalog={openCatalog}
          onLift={cover}
          onReleaseLift={uncover}
          onClose={closeActions}
          actions={actions}
          onEdit={startEdit}
          onReply={startReply}
        />
      ) : null}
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
                composer.clear();
                void blockUnknownContactFromChat();
              }}
            >
              {t("blockContact")}
            </Button>
            <Button variant="secondary" onPress={() => setConfirmBlock(false)}>
              {t("cancel")}
            </Button>
          </>
        }
      />
    </AppScreen>
  );
}

/** The open actions of one message, with an attachment's save and share when it holds one. */
function SelectedMessageActions({
  viewModel,
  lifted,
  catalogOpen,
  onOpenCatalog,
  onLift,
  onReleaseLift,
  onClose,
  actions,
  onEdit,
  onReply,
}: Pick<
  MessageActionsProps,
  | "lifted"
  | "catalogOpen"
  | "onOpenCatalog"
  | "onLift"
  | "onReleaseLift"
  | "onClose"
> & {
  readonly viewModel: ChatMessageViewModel;
  readonly actions: ReturnType<typeof useChatActions>;
  readonly onEdit: (message: LocalNostrMessage) => void;
  readonly onReply: (message: LocalNostrMessage) => void;
}) {
  const { message, privateImageInfo } = viewModel;
  const props = {
    canCopy: !privateImageInfo,
    canDelete: viewModel.canDelete,
    canEdit: viewModel.canEdit,
    canReplyOrReact: viewModel.canReplyOrReact,
    reactedWith: viewModel.reactions
      .filter((reaction) => reaction.reactedByMe)
      .map((reaction) => reaction.emoji),
    lifted,
    catalogOpen,
    onOpenCatalog,
    onLift,
    onReleaseLift,
    onClose,
    onCopy: () => actions.copy(message),
    onDelete: () => void actions.deleteMessage(message),
    onEdit: () => onEdit(message),
    onReact: (emoji: string) => actions.react(message, emoji),
    onReply: () => onReply(message),
  };
  return privateImageInfo ? (
    <AttachmentMessageActions
      {...props}
      payload={privateImageInfo}
      rumorId={(message.rumorId ?? "").trim() || null}
    />
  ) : (
    <MessageActions {...props} />
  );
}
