import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { normalizeMintUrl } from "@linky-fit/linky-core/utils/mint";
import {
  RegistryContext,
  useAtomSet,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import { paidOverlayContact } from "@linky-fit/linky-core/lib/paidOverlay";
import { isPendingDeferredReceive } from "@linky-fit/linky-core/lib/cashuTransfers";
import { extractCashuTokenFromText } from "@linky-fit/linky-core/lib/tokenText";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import {
  usePaidOverlayCommands,
  usePushToast,
  useSetStatus,
} from "@linky-fit/linky-core/react/shell";
import {
  useContactsRepository,
  useTransactionsRepository,
  useWalletRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { useSaveNpubContact } from "@linky-fit/linky-core/react/contacts/useSaveNpubContact";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useProvideOwnerCommands } from "@linky-fit/linky-core/react/useProvideOwnerCommands";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  useRememberFirstPayment,
  type Shortfall,
} from "@linky-fit/linky-core/react/wallet/paymentUi";
import { useAllowTestMints } from "@linky-fit/linky-core/react/wallet/useAllowTestMints";
import { useBankPaymentOfferSettlement } from "@linky-fit/linky-core/react/messages/useBankPaymentOffers";
import { useCashuPaymentRequests } from "@linky-fit/linky-core/react/wallet/useCashuPaymentRequests";
import { useContactPayments } from "@linky-fit/linky-core/react/wallet/useContactPayments";
import { useCashuDomain } from "@linky-fit/linky-core/react/wallet/useCashuDomain";
import { useDefaultMint } from "@linky-fit/linky-core/react/wallet/useDefaultMint";
import { useDeferredReceiveRetry } from "@linky-fit/linky-core/react/wallet/useDeferredReceiveRetry";
import { useFiatRatesSync } from "@linky-fit/linky-core/react/wallet/useFiatRates";
import { useInterruptedReceiveRecovery } from "@linky-fit/linky-core/react/wallet/useInterruptedReceiveRecovery";
import { useLightningPayments } from "@linky-fit/linky-core/react/wallet/useLightningPayments";
import { useLnurlWithdraw } from "@linky-fit/linky-core/react/wallet/useLnurlWithdraw";
import {
  useMintInfo,
  useMintInfoWatchers,
} from "@linky-fit/linky-core/react/wallet/useMintInfo";
import { useNpubCash } from "@linky-fit/linky-core/react/wallet/useNpubCash";
import { useOnchainTransfersShown } from "@linky-fit/linky-core/react/wallet/useOnchainTransfers";
import { useOwnNprofile } from "@linky-fit/linky-core/react/wallet/useOwnNprofile";
import { useLnAddressPayDraft } from "@linky-fit/linky-core/react/wallet/usePaymentDrafts";
import { usePaymentMintWarmup } from "@linky-fit/linky-core/react/wallet/usePaymentMintWarmup";
import { useReceivedSatByRequestId } from "@linky-fit/linky-core/react/wallet/useReceivedSatByRequestId";
import { useRequestMintUrls } from "@linky-fit/linky-core/react/wallet/useRequestMintUrls";
import type { SubscribeReconnect } from "@linky-fit/linky-core/react/wallet/useResumeOnLaunchAndOnline";
import { useRouteAmountResetEffects } from "@linky-fit/linky-core/react/wallet/useRouteAmountResetEffects";
import { useSaveCashuFromText } from "@linky-fit/linky-core/react/wallet/useSaveCashuFromText";
import { useScannedTextHandler } from "@linky-fit/linky-core/react/wallet/useScannedTextHandler";
import { useTokenSource } from "@linky-fit/linky-core/react/wallet/useTokenSource";
import { useTopupFlow } from "@linky-fit/linky-core/react/wallet/useTopupFlow";
import {
  useConfirmChatPayments,
  useSettleUnconfirmedPosts,
  useTransferCleanup,
} from "@linky-fit/linky-core/react/wallet/useTransferCleanup";
import { useWalletInventory } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { useWalletOps } from "@linky-fit/linky-core/react/wallet/useWalletOps";
import { useWalletResumes } from "@linky-fit/linky-core/react/wallet/useWalletResumes";
import {
  useIssuedTokenClaimWatch,
  useTokenRecovery,
} from "@linky-fit/linky-core/react/wallet/useWalletTokens";
import {
  useOwnerStorage,
  usePaymentLog,
} from "@linky-fit/linky-core/react/wallet/useWalletStorage";
import { ownedLightningAddressesAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import {
  chatMessagesAtom,
  localMessagesSettledAtom,
  localMessagesAtom,
  messagesByContactAtom,
} from "@linky-fit/linky-core/state/messages/readModel";
import { useCashuMessageAutoAccept } from "@linky-fit/linky-core/react/messages/useCashuMessageAutoAccept";
import { useCashuTokenMessageInfo } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  currentNpubAtom,
  currentNsecAtom,
} from "@linky-fit/linky-core/state/session/session";
import {
  pendingLightningInvoiceAtom,
  pendingLnurlWithdrawAtom,
} from "@linky-fit/linky-core/state/shell/confirmations";
import {
  scanCommandsAtom,
  scanEntryPointAtom,
  type ScanEntryPoint,
} from "@linky-fit/linky-core/state/shell/scan";
import {
  contactPaymentIntentAtom,
  payAmountAtom,
} from "@linky-fit/linky-core/state/wallet/contactPay";
import { lightningInvoiceAutoPayLimitAtom } from "@linky-fit/linky-core/state/wallet/prefs";
import { recurringSchedulerAtom } from "@linky-fit/linky-core/state/wallet/recurring";
import { receiveTokenDraftAtom } from "@linky-fit/linky-core/state/wallet/tokenActivity";
import { walletCommandsAtom } from "@linky-fit/linky-core/state/wallet/walletCommands";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import type { StoredProof, TokenText, TokenTransfer } from "@linky-fit/linkshu";
import { Effect } from "effect";
import type { ContactId } from "@linky-fit/linksync";
import { useContext, useCallback, useEffect, useMemo, useRef } from "react";
import { useOpenChatId } from "../chat/openChat";
import { useLoginSigners } from "../login/useLoginSigners";
import { useCopyText } from "../contacts/clipboard";
import { useCurrentRoute, useNavigate } from "../navigation/navigate";
import { presetMints } from "../platform/config";
import { defaultMintAtom } from "@linky-fit/linky-core/state/wallet/defaultMint";
import {
  useReceiptSwap,
  useSyncWaitingTokens,
} from "@linky-fit/linky-core/react/wallet/useMintTrust";
import {
  trustedMintsAtom,
  reviewTokenAtom,
  type ReviewToken,
} from "@linky-fit/linky-core/state/wallet/mintTrust";
import { contactScanTargetAtom } from "../scan/contactScanTarget";
import { useScanner } from "../scan/useScanner";
import {
  bankPaymentPayerKey,
  BANK_PAYMENT_OFFER_DETAILS_LOCK_KEY_PREFIX,
} from "@linky-fit/linky-core/lib/bankPaymentOfferStorage";
import { bankPaymentOfferStorage } from "../platform/bankPaymentOfferStorage";
import { makeOfferSettlement } from "../proxy/offerSettlement";
import { useNetworkReady } from "../shell/useNetworkReady";
import { useForgetTopupInvoiceRequestOffRoute } from "./topupInvoiceRequest";
import { useLegacyAcceptedTokenDrain } from "./useLegacyAcceptedTokenDrain";
import { useLinkshuCommands } from "./useLinkshuCommands";
import { mintMoveOfferAtom, useMintMoveOffer } from "./useMintMoveOffer";
import { useWalletNavigation } from "./walletNavigation";
import { useLocalNotification } from "../push/useLocalNotification";

const NO_MESSAGES: ReadonlyArray<LocalNostrMessage> = [];
const NO_PROOFS: ReadonlyArray<StoredProof> = [];
const NO_TRANSFERS: ReadonlyArray<TokenTransfer> = [];
// The resumers run again when their commands come back with the app becoming ready.
const NO_RECONNECT: SubscribeReconnect = () => () => {};

/**
 * The wallet's one owner: the work that keeps it healthy without a screen
 * (resumed topups, melts, autoswaps and receives, transfer cleanup, mint
 * info, npub.cash collection, fiat rates) and the payments and confirmations
 * the wallet screens start. Network work runs while the device is online and
 * the app in the foreground; each time it becomes so, the resumers run again,
 * as a page load and the `online` event run them on the web.
 */
export function WalletSync({ active }: { readonly active: boolean }) {
  const showLocalNotification = useLocalNotification();
  const network = useNetworkReady();
  const ready = network.ready && active;
  const { config, kv } = useAtomValue(platformAtom);
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const setStatus = useSetStatus();
  const copyText = useCopyText();
  const { formatDisplayedAmountParts } = useDisplayAmounts();
  const { dismissPaymentSending, showPaidOverlay, showPaymentSending } =
    usePaidOverlayCommands();
  const { logPaymentEvent, migrateLegacyPaymentEvents } = usePaymentLog();
  const { defaultMintUrl } = useDefaultMint();
  const { allowTestMints } = useAllowTestMints();
  const currentNpub = useAtomValue(currentNpubAtom);
  const currentNsec = useAtomValue(currentNsecAtom);
  const networkEnabled = Boolean(currentNsec) && ready;
  const commands = useLinkshuCommands();
  // Network work gets its command only while ready; a resumer handed it again runs again.
  const readyCommands = ready ? commands : null;
  const recoveryCommands = network.ready ? commands : null;
  const inventory = useWalletInventory();
  const { runQueued, walletOpRunning } = useWalletOps();
  const routeKind = useCurrentRoute()?.kind ?? "";
  const transactions = useTransactionsRepository();
  const walletRepository = useWalletRepository();
  const contactsRepository = useContactsRepository();
  const contacts = useAtomValue(contactsAtom);
  const localMessages = useAtomValue(localMessagesAtom);
  const navigation = useWalletNavigation();

  useEffect(() => {
    migrateLegacyPaymentEvents();
  }, [migrateLegacyPaymentEvents]);
  useLegacyAcceptedTokenDrain();

  const {
    cashuTokensHydratedRef,
    isCashuTokenKnownAny,
    isCashuTokenStored,
    rememberCashuTokenKnown,
  } = useCashuDomain({
    cashuTransfers: inventory.transfers,
    walletLoaded: inventory.loaded,
  });
  const {
    isMintDeleted,
    mintInfoByUrl,
    mintInfoDeduped,
    refreshMintInfo,
    touchMintInfo,
  } = useMintInfo();
  useMintInfoWatchers({
    allowTestMints,
    canRunNetworkWork: ready,
    defaultMintUrl,
    trustedMints: useAtomValue(trustedMintsAtom),
    walletProofs: inventory.proofs,
  });
  useFiatRatesSync(ready, kv);
  usePaymentMintWarmup({
    mintBalances: inventory.balances.perMint,
    routeKind,
    warmCashuMint: readyCommands?.warmCashuMint ?? null,
  });

  useConfirmChatPayments(localMessages, inventory.transfers);
  useSettleUnconfirmedPosts(inventory.transfers);
  useTransferCleanup({
    chatMessages: NO_MESSAGES,
    contacts,
    currentNpub,
    lifecycle: readyCommands?.cashuTransferLifecycle ?? null,
    nostrMessagesLocal: localMessages,
    nostrMessagesRecent: NO_MESSAGES,
    walletTransfers: inventory.transfers,
  });
  useWalletResumes({
    online: network.ready,
    operations: inventory.operations,
    pushToast,
    resumePendingCashuAutoswapClaims:
      recoveryCommands?.resumePendingCashuAutoswapClaims ?? null,
    resumePendingCashuMelts: recoveryCommands?.resumePendingCashuMelts ?? null,
    subscribeReconnect: NO_RECONNECT,
    t,
    transactions,
    visible: network.ready,
  });

  const requestMintUrls = useRequestMintUrls();
  const receivedSatByRequestId = useReceivedSatByRequestId();
  const { startBackgroundTopup } = useTopupFlow({
    defaultMintUrl,
    formatDisplayedAmountParts,
    leaveInvoice: navigation.leaveToWallet,
    logPaymentEvent,
    receivedSatByRequestId,
    requestMintUrls,
    resumePendingCashuTopups:
      recoveryCommands?.resumePendingCashuTopups ?? null,
    routeKind,
    showPaidOverlay,
    startCashuTopup: commands?.startCashuTopup ?? null,
    subscribeReconnect: NO_RECONNECT,
    t,
    topupRecipientNprofile: useOwnNprofile(currentNpub),
  });

  const setOwned = useAtomSet(ownedLightningAddressesAtom);
  const registry = useContext(RegistryContext);
  const { rules, swap } = useReceiptSwap();
  const reviewToken = useCallback(
    (receipt: ReviewToken) => {
      const mint = normalizeMintUrl(receipt.mint);
      if (registry.get(trustedMintsAtom).includes(mint)) return false;
      const item = { ...receipt, mint };
      const rule = rules?.find((rule) => rule.source === mint);
      const target = rule && (registry.get(defaultMintAtom) ?? rule.target);
      const review = () =>
        registry.update(reviewTokenAtom, (current) => current ?? item);
      if (
        target &&
        receipt.unit === "sat" &&
        receipt.proofIds.length &&
        registry.get(trustedMintsAtom).includes(target)
      ) {
        // The receive still holds the wallet queue. Let its swap run next.
        void swap(item, target, true).then((problem) => {
          if (problem) {
            setStatus(problem);
            review();
          }
        });
        return true;
      }
      review();
      reportAppLog({
        tag: "receive.review",
        summary: "Received funds at a new mint",
        payload: { mint, amount: receipt.amount },
      });
      return true;
    },
    [registry, rules, swap, setStatus],
  );
  useNpubCash({
    reviewToken,
    copyText,
    currentNpub,
    currentNsec,
    defaultMintUrl,
    formatDisplayedAmountParts,
    isMintDeleted,
    maybeShowPwaNotification: showLocalNotification,
    mintInfoByUrl,
    networkEnabled,
    profileNetworkEnabled: networkEnabled,
    pushToast,
    refreshMintInfo,
    rememberCashuTokenKnown,
    routeKind,
    serverUrl: config.npubCash.serverUrl,
    setOwnedProfileLightningAddresses: useCallback(
      (addresses: string[]) => setOwned((owned) => ({ ...owned, addresses })),
      [setOwned],
    ),
    setOwnedProfileLightningAddressesLoading: useCallback(
      (loading: boolean) => setOwned((owned) => ({ ...owned, loading })),
      [setOwned],
    ),
    setStatus,
    showPaidOverlay,
    t,
    touchMintInfo,
  });

  useForgetTopupInvoiceRequestOffRoute(routeKind);
  const draft = useLnAddressPayDraft();
  useRouteAmountResetEffects({
    routeKind,
    setContactPaymentIntent: useAtomSet(contactPaymentIntentAtom),
    setLnAddressPayAmount: draft.setLnAddressPayAmount,
    setLnAddressPayContactId: draft.setLnAddressPayContactId,
    setLnAddressPayNote: draft.setLnAddressPayNote,
    setPayAmount: useAtomSet(payAmountAtom),
  });
  const offerMintMove = useMintMoveOffer();
  const reportShortfall = useCallback(
    (shortfall: Shortfall) => {
      if (shortfall._tag === "NeedsMintMove") offerMintMove(shortfall);
      else setStatus(t("payInsufficient"));
    },
    [offerMintMove, setStatus, t],
  );
  const lightning = useLightningPayments({
    dismissPaymentSending,
    formatDisplayedAmountParts,
    leaveToWallet: navigation.leaveToWallet,
    rememberFirstPayment: useRememberFirstPayment(),
    reportShortfall,
    routeKind,
    setStatus,
    showPaidOverlay,
    showPaymentSending,
    t,
  });

  const findContact = useCallback(
    (contactId: string) =>
      paidOverlayContact(
        contacts.find((contact) => (contact.id ?? "") === contactId),
      ),
    [contacts],
  );
  const awaitCashuTokenReceived = useCallback(
    (tokenText: TokenText, timeoutMs: number) =>
      Effect.runPromise(walletRepository.awaitReceived(tokenText, timeoutMs)),
    [walletRepository],
  );
  const findTokenSource = useTokenSource();
  const saveCashuFromText = useSaveCashuFromText({
    allowTestMints,
    awaitCashuTokenReceived,
    findContact,
    findTokenSource,
    formatDisplayedAmountParts,
    isCashuTokenStored,
    isMintDeleted,
    logPaymentEvent,
    mintInfoByUrl,
    navigate: navigation.afterTokenSaved,
    reviewToken,
    receiveCashuToken: commands?.receiveCashuToken ?? null,
    refreshMintInfo,
    rememberCashuTokenKnown,
    runQueued,
    setCashuDraft: useAtomSet(receiveTokenDraftAtom),
    setStatus,
    showPaidOverlay,
    t,
    touchMintInfo,
  });
  // A receive the app starts takes its sender, note and request from the stored messages, so it waits for their first read.
  const messagesSettled = useAtomValue(localMessagesSettledAtom);
  const openChatId = useOpenChatId();
  const recentMessages = useAtomValue(messagesByContactAtom).recentMessages;
  useSyncWaitingTokens(
    inventory.loaded &&
      networkEnabled &&
      messagesSettled &&
      !!commands &&
      !walletOpRunning,
    saveCashuFromText,
  );
  useCashuMessageAutoAccept({
    autoAcceptedChatMessageIdsRef: useRef(new Set<string>()),
    cashuIsBusy: walletOpRunning,
    cashuTokensHydratedRef,
    chatOpen: openChatId !== null,
    chatMessages: useAtomValue(chatMessagesAtom(openChatId)),
    getCashuTokenMessageInfo: useCashuTokenMessageInfo(),
    isCashuTokenKnownAny,
    kv,
    nostrBootstrapReady: networkEnabled && messagesSettled,
    nostrMessagesRecent: recentMessages,
    saveCashuFromText,
  });
  // Claims of issued tokens elsewhere: checked when ready and every minute while any token is out.
  useIssuedTokenClaimWatch({
    walletProofs: ready ? inventory.proofs : NO_PROOFS,
    walletTransfers: ready ? inventory.transfers : NO_TRANSFERS,
  });
  const { readSeenMints, rememberSeenMint } = useOwnerStorage();
  const recurringScheduler = useAtomValue(recurringSchedulerAtom);
  const { operations, proofs } = inventory;
  const tokenRecovery = useTokenRecovery({
    allowTestMints,
    defaultMintUrl,
    isMintDeleted,
    mainMintUrl: config.mainMintUrl,
    mintInfoDeduped,
    readSeenMints,
    recoverEnvelopes: useCallback(
      async () => recurringScheduler?.read().recoverEnvelopes(),
      [recurringScheduler],
    ),
    rememberSeenMint,
    walletMints: useMemo(() => {
      const mints = new Set(presetMints);
      for (const proof of proofs) mints.add(proof.mint);
      for (const operation of operations) {
        mints.add(operation.mint);
        if (operation.sourceMint !== null) mints.add(operation.sourceMint);
      }
      return [...mints];
    }, [operations, proofs]),
  });
  useDeferredReceiveRetry({
    findTokenSource,
    reviewToken,
    deferredCount: inventory.operations.filter(isPendingDeferredReceive).length,
    retryInterrupted: useInterruptedReceiveRecovery(
      inventory.transfers,
      saveCashuFromText,
    ),
    formatDisplayedAmountParts,
    isMintDeleted,
    logPaymentEvent,
    mintInfoByUrl,
    onlineReady: inventory.loaded && networkEnabled && messagesSettled,
    refreshMintInfo,
    rememberCashuTokenKnown,
    resumeDeferredCashuReceives: commands?.resumeDeferredCashuReceives ?? null,
    runQueued,
    showPaidOverlay,
    subscribeReconnect: NO_RECONNECT,
    t,
    touchMintInfo,
  });

  const { push } = useNavigate();
  const openChatContact = useMemo(
    () =>
      openChatId === null
        ? null
        : (contacts.find((contact) => contact.id === openChatId) ?? null),
    [contacts, openChatId],
  );
  const latestLocalMessages = useLatest(localMessages);
  const paymentRequests = useCashuPaymentRequests({
    autoPayLimit: useAtomValue(lightningInvoiceAutoPayLimitAtom),
    chatMessages: useAtomValue(chatMessagesAtom(openChatId)),
    contacts,
    currentNpub,
    dismissPaymentSending,
    formatDisplayedAmountParts,
    latestMessages: useCallback(
      () => latestLocalMessages.current,
      [latestLocalMessages],
    ),
    nostrMessagesLocal: localMessages,
    nostrMessagesRecent: recentMessages,
    openChat: useCallback(
      (id: ContactId) => push({ kind: "chat", id }),
      [push],
    ),
    rememberFirstPayment: useRememberFirstPayment(),
    reportShortfall,
    saveNpubContact: useSaveNpubContact(),
    // Unknown senders are not among the contacts, and their requests are not paid from the chat.
    selectedChatContact: useMemo(
      () => (openChatContact === null ? null : { isUnknownContact: false }),
      [openChatContact],
    ),
    selectedContact: openChatContact,
    setStatus,
    showPaidOverlay,
    showPaymentSending,
    t,
    walletOpRunning,
  });

  const offerSettlement = useMemo(() => makeOfferSettlement(kv), [kv]);
  const settlement = useBankPaymentOfferSettlement();
  const publishSettled = settlement.respondToBankPaymentOfferWithGroupState;
  // Only settling an offer pays from here; the contact pay screen runs its own payments.
  const setPeerMove = useAtomSet(mintMoveOfferAtom);
  const { settleBankPaymentOffer: payAndPublishSettled } = useContactPayments({
    offerPeerMove: (move) => setPeerMove({ move }),
    ...settlement,
    respondToBankPaymentOfferWithGroupState: useMemo(
      () => offerSettlement.recordingDebit(publishSettled),
      [offerSettlement, publishSettled],
    ),
    cashuBalance: inventory.balances.spendable,
    contactPayMethod: null,
    contacts,
    dismissPaymentSending,
    formatDisplayedAmountParts,
    openChat: useCallback(
      (id: ContactId) => push({ kind: "chat", id }),
      [push],
    ),
    openLnAddressPay: () => {},
    payAmount: "",
    pushToast,
    rememberFirstPayment: useRememberFirstPayment(),
    reportShortfall,
    routeKind,
    selectedContact: null,
    setLnAddressPay: () => {},
    setStatus,
    settleOnlyEnqueuedTokens: true,
    showPaidOverlay,
    showPaymentSending,
    t,
  });

  const settleBankPaymentOffer = useCallback(
    async (message: LocalNostrMessage) => {
      const offer = settlement.getBankPaymentOfferForSettlement(message);
      if (
        !offer ||
        kv.getItem(
          bankPaymentPayerKey(offer.offererPublicKey, offer.offerId),
        ) !== offer.peer
      ) {
        setStatus(t("bankPaymentOfferOriginalDevice"));
        return;
      }
      try {
        await bankPaymentOfferStorage.withLeaseLock({
          key: `${BANK_PAYMENT_OFFER_DETAILS_LOCK_KEY_PREFIX}.${offer.offerId}`,
          timeoutMs: 0,
          fn: () =>
            offerSettlement.settle(
              message,
              payAndPublishSettled,
              publishSettled,
            ),
        });
      } catch {
        setStatus(t("bankPaymentOfferSettleNotSent"));
      }
    },
    [
      kv,
      settlement,
      setStatus,
      t,
      offerSettlement,
      payAndPublishSettled,
      publishSettled,
    ],
  );

  const lnurlWithdraw = useLnurlWithdraw({
    defaultMintUrl,
    setStatus,
    startBackgroundTopup,
    t,
  });
  const login = useLoginSigners();
  const notBuilt = async () => setStatus(t("screenNotBuilt"));
  // The scanner hands its text to the handler, which closes the scanner.
  const scannedTextRef = useRef<
    (
      text: string,
      entryPoint?: ScanEntryPoint,
      isClosed?: () => boolean,
    ) => Promise<void>
  >(async () => {});
  const scanner = useScanner({
    handleScannedText: useCallback(
      (text: string, entryPoint?: ScanEntryPoint, isClosed?: () => boolean) =>
        scannedTextRef.current(text, entryPoint, isClosed),
      [],
    ),
    pushToast,
    t,
  });
  const scanEntryPoint = useAtomValue(scanEntryPointAtom);
  const contactScanTarget = useAtomValue(contactScanTargetAtom);
  // A scanned npub is saved first; its page opens once the new row is read back.
  const savedContactNpub = useRef<string | null>(null);
  useEffect(() => {
    const npub = savedContactNpub.current;
    if (npub === null) return;
    const saved = contacts.find(
      (contact) => (contact.npub ?? "").trim() === npub,
    );
    if (saved === undefined) return;
    savedContactNpub.current = null;
    push({ kind: "contact", id: saved.id });
  }, [contacts, push]);
  const handleScannedText = useScannedTextHandler({
    canPayCashuRequest: paymentRequests.canPayCashuRequest,
    closeScan: scanner.closeScan,
    contacts,
    contactsRepository,
    currentNpub,
    extractCashuTokenFromText,
    lightningInvoiceAutoPayLimit: useAtomValue(
      lightningInvoiceAutoPayLimitAtom,
    ),
    lnurlProxyOrigin: config.lnurlProxyOrigin,
    navigate: navigation.openScanned,
    onchainSendEnabled: useOnchainTransfersShown(),
    onContactIdentifierScanned:
      routeKind === "contactNew" ? (contactScanTarget?.add ?? null) : null,
    openSavedContact: useCallback((npub: string) => {
      savedContactNpub.current = npub;
    }, []),
    payCashuPaymentRequest: paymentRequests.payCashuPaymentRequest,
    payLightningInvoiceWithCashu: lightning.payLightningInvoiceWithCashu,
    requestLightningInvoiceConfirmation: useAtomSet(
      pendingLightningInvoiceAtom,
    ),
    requestLinkauthLogin: login.requestLinkauthLogin,
    requestLnurlAuthConfirmation: login.requestLnurlAuthConfirmation,
    requestLnurlWithdrawConfirmation: useAtomSet(pendingLnurlWithdrawAtom),
    requestSiteLoginConfirmation: login.requestSiteLoginConfirmation,
    saveCashuFromText,
    scanAcceptsBankPayment:
      scanEntryPoint === "send" || routeKind === "manualPay",
    scanEntryPoint,
    setStatus,
    t,
  });
  useEffect(() => {
    scannedTextRef.current = handleScannedText;
  }, [handleScannedText]);

  useProvideOwnerCommands(walletCommandsAtom, {
    closeCashuPaymentRequestConfirmation:
      paymentRequests.closeCashuPaymentRequestConfirmation,
    closeLightningInvoiceConfirmation:
      lightning.closeLightningInvoiceConfirmation,
    closeLnurlWithdrawConfirmation:
      lnurlWithdraw.closeLnurlWithdrawConfirmation,
    closePaymentMintMeltConfirmation: notBuilt,
    confirmCashuPaymentRequest: paymentRequests.confirmCashuPaymentRequest,
    confirmLightningInvoicePayment: lightning.confirmLightningInvoicePayment,
    confirmLnurlWithdraw: lnurlWithdraw.confirmLnurlWithdraw,
    confirmPaymentMintMelt: notBuilt,
    enterCashuPaymentRequestAmount:
      paymentRequests.enterCashuPaymentRequestAmount,
    payChatPaymentRequest: paymentRequests.onPayChatPaymentRequest,
    payLightningAddressWithCashu: lightning.payLightningAddressWithCashu,
    payLightningInvoiceWithCashu: lightning.payLightningInvoiceWithCashu,
    payOnchainTransferPaymentRequest:
      paymentRequests.payOnchainTransferPaymentRequest,
    paySelectedContact: notBuilt,
    reclaimHandedOutTokens: tokenRecovery.reclaimHandedOutTokens,
    requestSelectedContact: notBuilt,
    restoreAndReclaimAllTokens: tokenRecovery.restoreAndReclaimAllTokens,
    restoreMissingTokens: tokenRecovery.restoreMissingTokens,
    saveCashuFromText,
    settleBankPaymentOffer,
  });
  useProvideOwnerCommands(scanCommandsAtom, {
    ...scanner,
    handleScannedText,
  });
  return null;
}
