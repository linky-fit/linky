import { decodeNpub } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  createChatMessageViewModelsBuilder,
  type ChatMessageViewModel,
} from "@linky-fit/linky-core/lib/chatMessageViewModels";
import { buildUnknownContactId } from "@linky-fit/linky-core/lib/contactIdentity";
import {
  bankPaymentOfferToOpen,
  mergeBankPaymentOffersIntoChatMessages,
} from "@linky-fit/linky-core/lib/bankPaymentOfferRows";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import type { CashuTokenMessageInfo } from "@linky-fit/linky-core/lib/tokenMessageInfo";
import type { ContactsNavigate } from "@linky-fit/linky-core/react/contacts/contactsDestination";
import {
  useOpenContactPay,
  useOpenNpubMessageContact,
  useUnknownSenderActions,
} from "@linky-fit/linky-core/react/contacts/useContactActions";
import { useChatContactById } from "@linky-fit/linky-core/react/contacts/useChatContact";
import {
  useDisplayContacts,
  useNpubMessageContactInfo,
  type ChatSelectedContact,
} from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { MessageId, type ContactId } from "@linky-fit/linksync";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import {
  useDisplayAmounts,
  useDisplayCurrencyCycle,
} from "@linky-fit/linky-core/react/displayAmounts";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  useCashuTokenMessageInfoOf,
  useWalletBalanceOf,
  useWalletInventory,
} from "@linky-fit/linky-core/react/wallet/useWalletInventory";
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
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { payWithCashuEnabledAtom } from "@linky-fit/linky-core/state/wallet/prefs";
import type { MintIcon } from "@linky-fit/linky-core/utils/mint";
import { FEEDBACK_CONTACT_NPUB } from "@linky-fit/linky-core/utils/constants";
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
  type VirtualListHandle,
  useMessageLift,
  useTourTarget,
} from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { Platform } from "react-native";
import { useDerivedValue } from "react-native-reanimated";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChatNearbyBanner } from "./ChatNearbyBanner";
import { AppScreen } from "../navigation/AppScreen";
import { ChatColumn } from "../navigation/keyboard";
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
import { useWalletCommands } from "../wallet/useWalletCommands";
import {
  ChatComposerContainer,
  type ChatCommands,
} from "./ChatComposerContainer";
import { ChatMessageList } from "./ChatMessageList";
import {
  ChatMessageMenuHost,
  type ChatMessageMenuHandle,
} from "./ChatMessageMenuHost";
import { ChatMessageRow, type ChatRowActions } from "./ChatMessageRow";
import {
  createMessageIdSet,
  createValueStore,
  useStoreValue,
  type ValueStore,
} from "./conversationStores";
import type { NpubMessageContactInfo } from "./MessagePills";
import { useNpubMessageContacts } from "@linky-fit/linky-core/react/contacts/useNpubMessageContacts";
import { useDiagnosticsState } from "../diagnostics/useDiagnosticsState";
import { useLocalReadCursor } from "./localReadCursor";
import { useObserveOpenChat } from "./openChat";

/** Messages added to the list each time it scrolls near its oldest one. */
const PAGE_SIZE = 60;

const chatIdOf = (id: string) => id;

// Rows that show no token or npub get lookups that never change, so wallet and contact updates skip them.
const noTokenInfo = (): CashuTokenMessageInfo | null => null;
const noContactInfo = (): NpubMessageContactInfo | null => null;
const NO_MINT_ICON: MintIcon = {
  failed: false,
  host: null,
  origin: null,
  url: null,
};
const noMintIcon = (): MintIcon => NO_MINT_ICON;
const plainAmount = (amount: number): string => String(amount);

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
  const { lang, t } = useTranslation();
  const { push, replace } = useNavigate();
  const tabsAtBottom = useTabsAtBottom();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { allowedDisplayCurrencies, cycleDisplayCurrency } =
    useDisplayCurrencyCycle();
  const { getMintIconUrl, markMintIconFailed } = useMintIcons();
  const inventory = useWalletInventory();
  const { config } = useAtomValue(platformAtom);
  const walletBalance = useWalletBalanceOf(inventory, config.mainMintUrl);
  const balance = inventory.loaded ? walletBalance : null;
  const getCashuTokenMessageInfo = useCashuTokenMessageInfoOf(inventory);
  const getNpubMessageContactInfo = useNpubMessageContactInfo();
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
  const payWithCashuEnabled = useAtomValue(payWithCashuEnabledAtom);
  const walletCommands = useWalletCommands();
  const contacts = useAtomValue(contactsAtom);
  const list = useRef<VirtualListHandle>(null);
  const commands = useRef<ChatCommands>(null);
  const menu = useRef<ChatMessageMenuHandle>(null);
  const lift = useMessageLift();
  // Only a menu on screen holds the list: a hold whose message went away before its menu opened leaves `active` set.
  const menuShown = useDerivedValue(
    () => lift.active.get() && lift.progress.get() > 0,
  );
  const [shownIds] = useState(createMessageIdSet);
  const [away] = useState(() => createValueStore(false));
  const [buildViewModels] = useState(createChatMessageViewModelsBuilder);
  const setFrameOffset = useCallback(
    (insetTop: number) => lift.frameOffsetY.set(-insetTop),
    [lift],
  );
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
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
  const latestMessage = conversation.at(-1);
  const { observe, seen } = useLocalReadCursor(
    contact.isUnknownContact ? chatId : null,
    latestMessage?.id,
    latestMessage?.createdAtSec,
  );
  const observeViewableKeys = useCallback(
    (keys: ReadonlyArray<string>) => {
      observe(keys);
      onViewableKeysChange(keys);
      shownIds.add(keys);
    },
    [observe, onViewableKeysChange, shownIds],
  );

  // The cursor as the conversation opened, so the divider stays where the unread messages began.
  const [unreadAfterSec] = useState(
    () =>
      contacts.find((candidate) => candidate.id === chatId)
        ?.chatLastSeenAtSec ?? seen,
  );

  const npub = normalizeNpubIdentifier(contact.npub ?? "");
  const hasUnknownPubkey = Boolean((contact.unknownPubkeyHex ?? "").trim());
  const isUnknown = contact.isUnknownContact === true;
  const ln = (contact.lnAddress ?? "").trim();
  const cashuBalance = balance?.cashuBalance ?? 0;
  const cashuIsBusy = balance?.cashuIsBusy ?? false;
  const viewModels = useMemo(
    () =>
      buildViewModels({
        bankPaymentOfferMessages,
        cashuBalanceAfterMelt: balance?.cashuBalanceAfterMelt ?? 0,
        cashuIsBusy,
        chatMessages: conversation,
        chatOwnPubkeyHex: ownPubkey,
        formatDisplayedAmountText,
        lang,
        peerSeenSinceSec: contact.chatPeerSeenSinceSec ?? 0,
        peerSeenUpToSec: contact.chatPeerSeenAtSec ?? 0,
        reactionsByMessageId,
        receivedSatByRequestId,
        t,
        tailCount: visibleCount,
      }),
    [
      balance?.cashuBalanceAfterMelt,
      bankPaymentOfferMessages,
      buildViewModels,
      cashuIsBusy,
      contact.chatPeerSeenAtSec,
      contact.chatPeerSeenSinceSec,
      conversation,
      formatDisplayedAmountText,
      lang,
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

  const canCycleUnit = allowedDisplayCurrencies.length > 1;
  // Rows keep one set of actions, so a row re-renders only when what it shows changes.
  const latest = useLatest({
    openNpubContact,
    addNpubMessageContacts,
    cycleDisplayCurrency,
    markMintIconFailed,
    walletCommands,
    push,
  });
  const rowActions = useMemo<ChatRowActions>(
    () => ({
      onOpenActions: (message, lifted) =>
        menu.current?.open(message.id, lifted),
      onReact: (message, emoji) => commands.current?.react(message, emoji),
      onReply: (message) => commands.current?.reply(message),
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
        void commands.current?.declinePaymentRequest(message),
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

  const name = (contact.name ?? "").trim();
  const savedId = isUnknown ? null : contacts.find((c) => c.id === chatId)?.id;
  const canPay =
    !isUnknown && (Boolean(ln) || (payWithCashuEnabled && Boolean(npub)));
  const canStartPay = Boolean(ln || npub) && cashuBalance > 0;
  const hasRecipient = Boolean(npub || hasUnknownPubkey);
  const payment = useMemo(
    () => ({
      canPay,
      canRequest: !isUnknown && hasRecipient,
      canStartPay,
      busy: cashuIsBusy,
      isFeedbackContact: npub === FEEDBACK_CONTACT_NPUB,
      pay: () => openContactPay(chatId, true),
      request: () => openContactPay(chatId, true, "request"),
    }),
    [
      canPay,
      canStartPay,
      cashuIsBusy,
      chatId,
      hasRecipient,
      isUnknown,
      npub,
      openContactPay,
    ],
  );

  const conversationLength = conversation.length;
  const handleEndReached = useCallback(
    () =>
      setVisibleCount((count) =>
        count < conversationLength ? count + PAGE_SIZE : count,
      ),
    [conversationLength],
  );
  const emptyList = useMemo(() => <EmptyState title={t("chatEmpty")} />, [t]);
  const settleBankPaymentOfferDisabled = balance?.cashuIsBusy ?? true;
  const renderMessageRow = useCallback(
    (viewModel: ChatMessageViewModel, preview = false) => {
      const showsAmounts =
        viewModel.hasCashuText ||
        viewModel.paymentRequestInfo !== null ||
        viewModel.bankPaymentOfferInfo !== null;
      return (
        <ChatMessageRow
          viewModel={viewModel}
          firstUnread={viewModel.message.id === firstUnreadId}
          t={t}
          formatDisplayedAmountText={
            showsAmounts ? formatDisplayedAmountText : plainAmount
          }
          getCashuTokenMessageInfo={
            viewModel.hasCashuText ? getCashuTokenMessageInfo : noTokenInfo
          }
          getMintIconUrl={viewModel.hasCashuText ? getMintIconUrl : noMintIcon}
          getNpubMessageContactInfo={
            viewModel.hasNpubText ? getNpubMessageContactInfo : noContactInfo
          }
          canOpenBankPaymentOfferDetails={!isUnknown}
          settleBankPaymentOfferDisabled={
            viewModel.bankPaymentOfferInfo !== null &&
            settleBankPaymentOfferDisabled
          }
          payPaymentRequestBusy={
            viewModel.paymentRequestInfo !== null && cashuIsBusy
          }
          actions={rowActions}
          contactsGroupAssignment={
            contactsGroupAssignment?.messageId === viewModel.message.id
              ? contactsGroupAssignment
              : null
          }
          shownIds={shownIds}
          preview={preview}
        />
      );
    },
    [
      cashuIsBusy,
      contactsGroupAssignment,
      firstUnreadId,
      formatDisplayedAmountText,
      getCashuTokenMessageInfo,
      getMintIconUrl,
      getNpubMessageContactInfo,
      isUnknown,
      rowActions,
      settleBankPaymentOfferDisabled,
      shownIds,
      t,
    ],
  );
  const renderPreview = useCallback(
    (viewModel: ChatMessageViewModel) => renderMessageRow(viewModel, true),
    [renderMessageRow],
  );
  const scrollToStart = useCallback(() => list.current?.scrollToStart(), []);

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
        content={<ChatTitle name={name} npub={npub} savedId={savedId} />}
        trailing={savedId ? <ChatEditContactButton savedId={savedId} /> : null}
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
                <ChatMessageList
                  listRef={list}
                  rows={rows}
                  renderRow={renderMessageRow}
                  empty={emptyList}
                  onEndReached={handleEndReached}
                  onAwayFromStartChange={away.set}
                  onViewableKeysChange={observeViewableKeys}
                  onContentInsetTopChange={
                    Platform.OS === "android" ? setFrameOffset : undefined
                  }
                  freeze={menuShown}
                />
              </Stack>
            }
            composer={
              <>
                <ScrollToLatestButton away={away} onPress={scrollToStart} />
                <ChatComposerContainer
                  chatId={chatId}
                  contact={contact}
                  chatMessages={chatMessages}
                  hasRecipient={hasRecipient}
                  formatDisplayedAmountText={formatDisplayedAmountText}
                  onSent={scrollToLatest}
                  commandsRef={commands}
                  payment={payment}
                  getCashuTokenMessageInfo={getCashuTokenMessageInfo}
                  getMintIconUrl={getMintIconUrl}
                  getNpubMessageContactInfo={getNpubMessageContactInfo}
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

/** The peer's avatar and name in the top bar, opening a saved contact. */
function ChatTitle({
  name,
  npub,
  savedId,
}: {
  readonly name: string;
  readonly npub: string | null;
  readonly savedId: ContactId | null | undefined;
}) {
  const { t } = useTranslation();
  const pictures = useNostrPictureByNpub();
  const { push } = useNavigate();
  return (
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
  );
}

function ChatEditContactButton({ savedId }: { readonly savedId: ContactId }) {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const editTarget = useTourTarget("contact-edit");
  return (
    <IconButton
      icon="Pencil"
      size="sm"
      accessibilityLabel={t("edit")}
      testID="chat-edit-contact"
      ref={editTarget}
      onPress={() => push({ kind: "contactEdit", id: savedId })}
    />
  );
}

/** Scrolls back to the newest message once the list is scrolled away from it. */
function ScrollToLatestButton({
  away,
  onPress,
}: {
  readonly away: ValueStore<boolean>;
  readonly onPress: () => void;
}) {
  const { t } = useTranslation();
  const isAway = useStoreValue(away);
  // Android reports the keyboard's padding as scroll while it animates, which reads as scrolled away.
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
