import {
  useAtomSet,
  useAtomSuspense,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import { isPendingDeferredReceive } from "@linky-fit/linky-core/lib/cashuTransfers";
import { makeLnurlInvoiceFetcher } from "@linky-fit/linky-core/lib/lnurlPay";
import { paidOverlayContact } from "@linky-fit/linky-core/lib/paidOverlay";
import { extractCashuTokenFromText } from "@linky-fit/linky-core/lib/tokenText";
import { useSaveNpubContact } from "@linky-fit/linky-core/react/contacts/useSaveNpubContact";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useBankPaymentOfferSettlement } from "@linky-fit/linky-core/react/messages/useBankPaymentOffers";
import { useCashuMessageAutoAccept } from "@linky-fit/linky-core/react/messages/useCashuMessageAutoAccept";
import { useSendTokenMessage } from "@linky-fit/linky-core/react/messages/useSendTokenMessage";
import * as Shell from "@linky-fit/linky-core/react/shell";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import * as Sync from "@linky-fit/linky-core/react/useLinksync";
import { useProvideOwnerCommands } from "@linky-fit/linky-core/react/useProvideOwnerCommands";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import * as PayUi from "@linky-fit/linky-core/react/wallet/paymentUi";
import { useAllowTestMints } from "@linky-fit/linky-core/react/wallet/useAllowTestMints";
import { useCashuDomain } from "@linky-fit/linky-core/react/wallet/useCashuDomain";
import { useCashuPaymentRequests } from "@linky-fit/linky-core/react/wallet/useCashuPaymentRequests";
import { useContactPayments } from "@linky-fit/linky-core/react/wallet/useContactPayments";
import { useDefaultMint } from "@linky-fit/linky-core/react/wallet/useDefaultMint";
import { useDeferredReceiveRetry } from "@linky-fit/linky-core/react/wallet/useDeferredReceiveRetry";
import { useFiatRatesSync } from "@linky-fit/linky-core/react/wallet/useFiatRates";
import { useInterruptedReceiveRecovery } from "@linky-fit/linky-core/react/wallet/useInterruptedReceiveRecovery";
import { useLightningPayments } from "@linky-fit/linky-core/react/wallet/useLightningPayments";
import { useLnurlWithdraw } from "@linky-fit/linky-core/react/wallet/useLnurlWithdraw";
import * as MintInfo from "@linky-fit/linky-core/react/wallet/useMintInfo";
import { useNpubCash } from "@linky-fit/linky-core/react/wallet/useNpubCash";
import { useOnchainTransfersShown } from "@linky-fit/linky-core/react/wallet/useOnchainTransfers";
import { useOwnNprofile } from "@linky-fit/linky-core/react/wallet/useOwnNprofile";
import { useLnAddressPayDraft } from "@linky-fit/linky-core/react/wallet/usePaymentDrafts";
import { usePaymentMintWarmup } from "@linky-fit/linky-core/react/wallet/usePaymentMintWarmup";
import { useReceivedSatByRequestId } from "@linky-fit/linky-core/react/wallet/useReceivedSatByRequestId";
import { useRecurringPaymentsScheduler } from "@linky-fit/linky-core/react/wallet/useRecurringPaymentsScheduler";
import { useRequestMintUrls } from "@linky-fit/linky-core/react/wallet/useRequestMintUrls";
import type { SubscribeReconnect } from "@linky-fit/linky-core/react/wallet/useResumeOnLaunchAndOnline";
import { useRouteAmountResetEffects } from "@linky-fit/linky-core/react/wallet/useRouteAmountResetEffects";
import { useSaveCashuFromText } from "@linky-fit/linky-core/react/wallet/useSaveCashuFromText";
import { useScannedTextHandler } from "@linky-fit/linky-core/react/wallet/useScannedTextHandler";
import { useTopupFlow } from "@linky-fit/linky-core/react/wallet/useTopupFlow";
import { useTransferCleanup } from "@linky-fit/linky-core/react/wallet/useTransferCleanup";
import * as Inv from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { useWalletOps } from "@linky-fit/linky-core/react/wallet/useWalletOps";
import { useWalletResumes } from "@linky-fit/linky-core/react/wallet/useWalletResumes";
import * as WStore from "@linky-fit/linky-core/react/wallet/useWalletStorage";
import * as WTok from "@linky-fit/linky-core/react/wallet/useWalletTokens";
import { ownedLightningAddressesAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { chatWritesAtom } from "@linky-fit/linky-core/state/messages/chatWrites";
import * as Msg from "@linky-fit/linky-core/state/messages/readModel";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import * as Sess from "@linky-fit/linky-core/state/session/session";
import * as Conf from "@linky-fit/linky-core/state/shell/confirmations";
import * as Scan from "@linky-fit/linky-core/state/shell/scan";
import * as CPay from "@linky-fit/linky-core/state/wallet/contactPay";
import { logPayStep } from "@linky-fit/linky-core/state/wallet/paymentLog";
import { lightningInvoiceAutoPayLimitAtom } from "@linky-fit/linky-core/state/wallet/prefs";
import { recurringSchedulerAtom } from "@linky-fit/linky-core/state/wallet/recurring";
import { receiveTokenDraftAtom } from "@linky-fit/linky-core/state/wallet/tokenActivity";
import { walletCommandsAtom } from "@linky-fit/linky-core/state/wallet/walletCommands";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import type { StoredProof, TokenTransfer } from "@linky-fit/linkshu";
import type { ContactId } from "@linky-fit/linksync";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useOpenChatId } from "../chat/openChat";
import { useCopyText } from "../contacts/clipboard";
import { useLoginSigners } from "../login/useLoginSigners";
import { useCurrentRoute, useNavigate } from "../navigation/navigate";
import { presetMints } from "../platform/config";
import { runsWhileHidden, subscribeWakeups } from "../platform/wakeups";
import { makeOfferSettlement } from "../proxy/offerSettlement";
import { useLocalNotification } from "../push/useLocalNotification";
import { contactScanTargetAtom } from "../scan/contactScanTarget";
import { useScanner } from "../scan/useScanner";
import { useNetworkReady } from "../shell/useNetworkReady";
import * as H from "./hooks";
import { useLinkshuCommands } from "./useLinkshuCommands";

const NO_MESSAGES: ReadonlyArray<LocalNostrMessage> = [];
const NO_PROOFS: ReadonlyArray<StoredProof> = [];
const NO_TRANSFERS: ReadonlyArray<TokenTransfer> = [];
const NO_RECONNECT: SubscribeReconnect = () => () => {};
const NO_GUARD = async () => () => {};
const noop = () => {};

export function RecurringPaymentsSync() {
  const { ready } = useNetworkReady();
  const { config, lifecycle } = useAtomValue(platformAtom);
  const chatWrites = useAtomSuspense(chatWritesAtom).value;
  const cmds = useLinkshuCommands();
  const sendTokenMessage = useSendTokenMessage({
    ...chatWrites,
    currentNpub: useAtomValue(Sess.currentNpubAtom),
    logPayStep,
    nostrMessagesLocal: useAtomValue(Msg.localMessagesAtom),
  });
  const scheduler = useRecurringPaymentsScheduler({
    ...Shell.usePaidOverlayCommands(),
    ...useDisplayAmounts(),
    acquireWalletWorkGuard: lifecycle.acquireWalletWorkGuard ?? NO_GUARD,
    contacts: useAtomValue(contactsAtom),
    envelopes: ready || runsWhileHidden ? (cmds?.cashuEnvelopes ?? null) : null,
    fetchLnurlInvoice: useMemo(
      () => makeLnurlInvoiceFetcher(config.lnurlProxyOrigin),
      [config.lnurlProxyOrigin],
    ),
    hydrated: Sync.useAccountHydrated(),
    isOnline: lifecycle.isOnline,
    logPaymentEvent: WStore.usePaymentLog().logPaymentEvent,
    maybeShowPwaNotification: useLocalNotification(),
    mintBalances: Inv.useWalletInventory().balances.perMint,
    pushToast: Shell.usePushToast(),
    repository: Sync.useRecurringPaymentsRepository(),
    sendTokenMessage,
    subscribeWakeups,
    t: useTranslation().t,
    withTabLockIfFree: lifecycle.withTabLockIfFree,
  });
  useProvideOwnerCommands(recurringSchedulerAtom, scheduler);
  return null;
}

export function WalletSync() {
  const showLocalNotification = useLocalNotification();
  const { ready } = useNetworkReady();
  const { config, kv } = useAtomValue(platformAtom);
  const { t } = useTranslation();
  const pushToast = Shell.usePushToast();
  const setStatus = Shell.useSetStatus();
  const copyText = useCopyText();
  const { formatDisplayedAmountParts } = useDisplayAmounts();
  const overlay = Shell.usePaidOverlayCommands();
  const rememberFirstPayment = PayUi.useRememberFirstPayment();
  const { logPaymentEvent, migrateLegacyPaymentEvents } =
    WStore.usePaymentLog();
  const { defaultMintChoice, defaultMintUrl, suggestDefaultMint } =
    useDefaultMint();
  const { allowTestMints } = useAllowTestMints();
  const currentNpub = useAtomValue(Sess.currentNpubAtom);
  const currentNsec = useAtomValue(Sess.currentNsecAtom);
  const hydrated = Sync.useAccountHydrated();
  const networkEnabled = Boolean(currentNsec) && hydrated && ready;
  const cmds = useLinkshuCommands();
  const readyCmds = ready ? cmds : null;
  const inv = Inv.useWalletInventory();
  const { runQueued, walletOpRunning } = useWalletOps();
  const routeKind = useCurrentRoute()?.kind ?? "";
  const transactions = Sync.useTransactionsRepository();
  const contactsRepository = Sync.useContactsRepository();
  const contacts = useAtomValue(contactsAtom);
  const localMessages = useAtomValue(Msg.localMessagesAtom);
  const nav = H.useWalletNavigation();
  const { push } = useNavigate();
  const openChat = useCallback(
    (id: ContactId) => push({ kind: "chat", id }),
    [push],
  );

  useEffect(() => migrateLegacyPaymentEvents(), [migrateLegacyPaymentEvents]);
  H.useLegacyAcceptedTokenDrain();

  const cashu = useCashuDomain({
    cashuTransfers: inv.transfers,
    walletLoaded: inv.loaded,
  });
  const mintInfo = MintInfo.useMintInfo();
  const base = { formatDisplayedAmountParts, t, ...overlay };
  const mintBase = { ...base, ...mintInfo, ...cashu };

  MintInfo.useMintInfoWatchers({
    allowTestMints,
    canRunNetworkWork: ready,
    defaultMintUrl,
    mainMintUrl: config.mainMintUrl,
    presetMints,
    walletProofs: inv.proofs,
  });
  useFiatRatesSync(ready, kv);
  usePaymentMintWarmup({
    mintBalances: inv.balances.perMint,
    routeKind,
    warmCashuMint: readyCmds?.warmCashuMint ?? null,
  });
  useTransferCleanup({
    chatMessages: NO_MESSAGES,
    contacts,
    currentNpub,
    lifecycle: readyCmds?.cashuTransferLifecycle ?? null,
    nostrMessagesLocal: localMessages,
    nostrMessagesRecent: NO_MESSAGES,
    walletTransfers: inv.transfers,
  });
  useWalletResumes({
    online: ready,
    operations: inv.operations,
    pushToast,
    resumePendingCashuAutoswapClaims:
      readyCmds?.resumePendingCashuAutoswapClaims ?? null,
    resumePendingCashuMelts: readyCmds?.resumePendingCashuMelts ?? null,
    subscribeReconnect: NO_RECONNECT,
    t,
    transactions,
    visible: ready,
  });

  const { startBackgroundTopup } = useTopupFlow({
    ...base,
    defaultMintUrl,
    leaveInvoice: nav.leaveToWallet,
    logPaymentEvent,
    mainMintUrl: config.mainMintUrl,
    receivedSatByRequestId: useReceivedSatByRequestId(),
    requestMintUrls: useRequestMintUrls(config.mainMintUrl),
    resumePendingCashuTopups: readyCmds?.resumePendingCashuTopups ?? null,
    routeKind,
    startCashuTopup: cmds?.startCashuTopup ?? null,
    subscribeReconnect: NO_RECONNECT,
    topupRecipientNprofile: useOwnNprofile(currentNpub),
  });

  const setOwned = useAtomSet(ownedLightningAddressesAtom);
  useNpubCash({
    ...mintBase,
    copyText,
    currentNpub,
    currentNsec,
    defaultMintChoice,
    maybeShowPwaNotification: showLocalNotification,
    networkEnabled,
    npubCashInfoInFlightRef: useRef(false),
    npubCashInfoLoadedAtMsRef: useRef(0),
    npubCashInfoLoadedForNpubRef: useRef<string | null>(null),
    profileNetworkEnabled: networkEnabled,
    pushToast,
    routeKind,
    serverUrl: config.npubCash.serverUrl,
    setOwnedProfileLightningAddresses: useCallback(
      (addresses: string[]) => setOwned((o) => ({ ...o, addresses })),
      [setOwned],
    ),
    setOwnedProfileLightningAddressesLoading: useCallback(
      (loading: boolean) => setOwned((o) => ({ ...o, loading })),
      [setOwned],
    ),
    setStatus,
    suggestDefaultMint,
  });

  H.useForgetTopupInvoiceRequestOffRoute(routeKind);
  useRouteAmountResetEffects({
    ...useLnAddressPayDraft(),
    routeKind,
    setContactPaymentIntent: useAtomSet(CPay.contactPaymentIntentAtom),
    setPayAmount: useAtomSet(CPay.payAmountAtom),
  });

  const offerMintMove = H.useMintMoveOffer();
  const reportShortfall = useCallback(
    (s: PayUi.Shortfall) =>
      s._tag === "NeedsMintMove"
        ? offerMintMove(s)
        : setStatus(t("payInsufficient")),
    [offerMintMove, setStatus, t],
  );
  const payBase = { ...base, rememberFirstPayment, reportShortfall, setStatus };
  const lightning = useLightningPayments({
    ...payBase,
    leaveToWallet: nav.leaveToWallet,
    routeKind,
  });

  const findContact = useCallback(
    (id: string) =>
      paidOverlayContact(contacts.find((c) => (c.id ?? "") === id)),
    [contacts],
  );
  const saveCashuFromText = useSaveCashuFromText({
    ...mintBase,
    allowTestMints,
    findContact,
    logPaymentEvent,
    navigate: nav.afterTokenSaved,
    receiveCashuToken: cmds?.receiveCashuToken ?? null,
    runQueued,
    setCashuDraft: useAtomSet(receiveTokenDraftAtom),
    setStatus,
  });

  const openChatId = useOpenChatId();
  const recentMessages = useAtomValue(Msg.messagesByContactAtom).recentMessages;
  const openChatMessages = useAtomValue(Msg.chatMessagesAtom(openChatId));
  useCashuMessageAutoAccept({
    ...cashu,
    autoAcceptedChatMessageIdsRef: useRef(new Set<string>()),
    cashuIsBusy: walletOpRunning,
    chatOpen: openChatId !== null,
    chatMessages: openChatMessages,
    getCashuTokenMessageInfo: Inv.useCashuTokenMessageInfo(),
    kv,
    nostrBootstrapReady: networkEnabled,
    nostrMessagesRecent: recentMessages,
    saveCashuFromText,
  });
  useInterruptedReceiveRecovery({
    cashuTransfers: inv.transfers,
    messages: recentMessages,
    ready: inv.loaded && networkEnabled && cmds?.receiveCashuToken != null,
    saveCashuFromText,
  });
  WTok.useIssuedTokenClaimWatch({
    walletProofs: ready ? inv.proofs : NO_PROOFS,
    walletTransfers: ready ? inv.transfers : NO_TRANSFERS,
  });

  const recurringScheduler = useAtomValue(recurringSchedulerAtom);
  const { operations, proofs } = inv;
  const tokenRecovery = WTok.useTokenRecovery({
    ...mintInfo,
    ...WStore.useOwnerStorage(),
    allowTestMints,
    defaultMintUrl,
    mainMintUrl: config.mainMintUrl,
    recoverEnvelopes: useCallback(
      async () => recurringScheduler?.read().recoverEnvelopes(),
      [recurringScheduler],
    ),
    walletMints: useMemo(() => {
      const m = new Set<string>(proofs.map((p) => p.mint));
      for (const op of operations) {
        m.add(op.mint);
        if (op.sourceMint !== null) m.add(op.sourceMint);
      }
      return [...m];
    }, [operations, proofs]),
  });
  useDeferredReceiveRetry({
    ...mintBase,
    deferredCount: operations.filter(isPendingDeferredReceive).length,
    logPaymentEvent,
    onlineReady: ready,
    resumeDeferredCashuReceives: cmds?.resumeDeferredCashuReceives ?? null,
    runQueued,
    subscribeReconnect: NO_RECONNECT,
  });

  const openChatContact = useMemo(
    () =>
      openChatId === null
        ? null
        : (contacts.find((c) => c.id === openChatId) ?? null),
    [contacts, openChatId],
  );
  const latestLocalMessages = useLatest(localMessages);
  const autoPayLimit = useAtomValue(lightningInvoiceAutoPayLimitAtom);
  const paymentRequests = useCashuPaymentRequests({
    ...payBase,
    autoPayLimit,
    chatMessages: openChatMessages,
    contacts,
    currentNpub,
    latestMessages: useCallback(
      () => latestLocalMessages.current,
      [latestLocalMessages],
    ),
    mainMintUrl: config.mainMintUrl,
    nostrMessagesLocal: localMessages,
    nostrMessagesRecent: recentMessages,
    openChat,
    saveNpubContact: useSaveNpubContact(),
    selectedChatContact: useMemo(
      () => (openChatContact === null ? null : { isUnknownContact: false }),
      [openChatContact],
    ),
    selectedContact: openChatContact,
    walletOpRunning,
  });

  const offerSettlement = useMemo(() => makeOfferSettlement(kv), [kv]);
  const settlement = useBankPaymentOfferSettlement();
  const publishSettled = settlement.respondToBankPaymentOfferWithGroupState;
  const { settleBankPaymentOffer: payAndPublishSettled } = useContactPayments({
    ...settlement,
    ...payBase,
    respondToBankPaymentOfferWithGroupState: useMemo(
      () => offerSettlement.recordingDebit(publishSettled),
      [offerSettlement, publishSettled],
    ),
    cashuBalance: inv.balances.spendable,
    contactPayMethod: null,
    contacts,
    openChat,
    openLnAddressPay: noop,
    payAmount: "",
    pushToast,
    routeKind,
    selectedContact: null,
    setLnAddressPay: noop,
    settleOnlyEnqueuedTokens: true,
    walletOpRunning,
  });
  const settleBankPaymentOffer = useCallback(
    (m: LocalNostrMessage) =>
      offerSettlement.settle(m, payAndPublishSettled, publishSettled),
    [offerSettlement, payAndPublishSettled, publishSettled],
  );

  const lnurlWithdraw = useLnurlWithdraw({
    defaultMintUrl,
    setStatus,
    startBackgroundTopup,
    t,
  });
  const login = useLoginSigners();
  const notBuilt = async () => setStatus(t("screenNotBuilt"));
  const scannedTextRef = useRef<
    (text: string, ep?: Scan.ScanEntryPoint) => Promise<void>
  >(async () => {});
  const scanner = useScanner({
    handleScannedText: useCallback(
      (text: string, ep?: Scan.ScanEntryPoint) =>
        scannedTextRef.current(text, ep),
      [],
    ),
    pushToast,
    t,
  });
  const scanEntryPoint = useAtomValue(Scan.scanEntryPointAtom);
  const contactScanTarget = useAtomValue(contactScanTargetAtom);
  const savedContactNpub = useRef<string | null>(null);
  useEffect(() => {
    const npub = savedContactNpub.current;
    if (npub === null) return;
    const saved = contacts.find((c) => (c.npub ?? "").trim() === npub);
    if (saved === undefined) return;
    savedContactNpub.current = null;
    push({ kind: "contact", id: saved.id });
  }, [contacts, push]);

  const handleScannedText = useScannedTextHandler({
    ...login,
    ...paymentRequests,
    ...lightning,
    closeScan: scanner.closeScan,
    contacts,
    contactsRepository,
    currentNpub,
    extractCashuTokenFromText,
    lightningInvoiceAutoPayLimit: autoPayLimit,
    lnurlProxyOrigin: config.lnurlProxyOrigin,
    navigate: nav.openScanned,
    onchainSendEnabled: useOnchainTransfersShown(),
    onContactIdentifierScanned:
      routeKind === "contactNew" ? (contactScanTarget?.add ?? null) : null,
    openSavedContact: useCallback((npub: string) => {
      savedContactNpub.current = npub;
    }, []),
    requestLightningInvoiceConfirmation: useAtomSet(
      Conf.pendingLightningInvoiceAtom,
    ),
    requestLnurlWithdrawConfirmation: useAtomSet(Conf.pendingLnurlWithdrawAtom),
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
    ...paymentRequests,
    ...lightning,
    ...lnurlWithdraw,
    ...tokenRecovery,
    closePaymentMintMeltConfirmation: notBuilt,
    confirmPaymentMintMelt: notBuilt,
    payChatPaymentRequest: paymentRequests.onPayChatPaymentRequest,
    paySelectedContact: notBuilt,
    requestSelectedContact: notBuilt,
    saveCashuFromText,
    settleBankPaymentOffer,
  });
  useProvideOwnerCommands(Scan.scanCommandsAtom, {
    ...scanner,
    handleScannedText,
  });
  return null;
}
