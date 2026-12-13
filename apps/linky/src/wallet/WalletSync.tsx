import * as Links from "@linky-fit/linkstr-react";
import * as LW from "@linky-fit/linky-core/lib/wallet";
import { paidOverlayContact } from "@linky-fit/linky-core/lib/misc";
import { useSaveNpubContact } from "@linky-fit/linky-core/react/contacts";
import * as RM from "@linky-fit/linky-core/react/misc";
import * as RMsg from "@linky-fit/linky-core/react/messages";
import * as RW from "@linky-fit/linky-core/react/wallet";
import * as CS from "@linky-fit/linky-core/state/contacts";
import * as Msg from "@linky-fit/linky-core/state/messages";
import * as Sess from "@linky-fit/linky-core/state/session";
import * as Sh from "@linky-fit/linky-core/state/shell";
import * as SW from "@linky-fit/linky-core/state/wallet";
import type { LocalNostrMessage } from "@linky-fit/linky-core/utils";
import type { StoredProof, TokenTransfer } from "@linky-fit/linkshu";
import type { ContactId } from "@linky-fit/linksync";
import {
  useCallback as cb,
  useEffect as eff,
  useMemo as memo,
  useRef as ref,
} from "react";
import { useOpenChatId } from "../chat/openChat";
import { useCopyText } from "../contacts/helpers";
import { useLoginSigners } from "../login/useLoginSigners";
import { useCurrentRoute, useNavigate } from "../navigation/navigate";
import { presetMints } from "../platform/config";
import { runsWhileHidden, subscribeWakeups } from "../platform/device";
import { makeOfferSettlement } from "../proxy/helpers";
import { useLocalNotification } from "../push/pushPlatform";
import { contactScanTargetAtom, useScanner } from "../scan/useScanner";
import { useNetworkReady } from "../shell/shellHooks";
import * as H from "./hooks";
const NO_MSG: ReadonlyArray<LocalNostrMessage> = [];
const NO_PR: ReadonlyArray<StoredProof> = [];
const NO_TR: ReadonlyArray<TokenTransfer> = [];
const NO_REC: RW.SubscribeReconnect = () => () => {};
const NO_GUARD = async () => () => {};
const noop = () => {};
const useV = Links.useAtomValue;
const useS = Links.useAtomSet;
export function RecurringPaymentsSync() {
  const { ready } = useNetworkReady();
  const { config, lifecycle } = useV(Sess.platformAtom);
  const cmds = H.useLinkshuCommands();
  const sendTokenMessage = RMsg.useSendTokenMessage({
    ...Links.useAtomSuspense(Msg.chatWritesAtom).value,
    currentNpub: useV(Sess.currentNpubAtom),
    logPayStep: SW.logPayStep,
    nostrMessagesLocal: useV(Msg.localMessagesAtom),
  });
  const fetchLnurlInvoice = memo(
    () => LW.makeLnurlInvoiceFetcher(config.lnurlProxyOrigin),
    [config.lnurlProxyOrigin],
  );
  RM.useProvideOwnerCommands(
    SW.recurringSchedulerAtom,
    RW.useRecurringPaymentsScheduler({
      ...RM.usePaidOverlayCommands(),
      ...RM.useDisplayAmounts(),
      acquireWalletWorkGuard: lifecycle.acquireWalletWorkGuard ?? NO_GUARD,
      contacts: useV(CS.contactsAtom),
      envelopes:
        ready || runsWhileHidden ? (cmds?.cashuEnvelopes ?? null) : null,
      fetchLnurlInvoice,
      hydrated: RM.useAccountHydrated(),
      isOnline: lifecycle.isOnline,
      logPaymentEvent: RW.usePaymentLog().logPaymentEvent,
      maybeShowPwaNotification: useLocalNotification(),
      mintBalances: RW.useWalletInventory().balances.perMint,
      pushToast: RM.usePushToast(),
      repository: RM.useRecurringPaymentsRepository(),
      sendTokenMessage,
      subscribeWakeups,
      t: RM.useTranslation().t,
      withTabLockIfFree: lifecycle.withTabLockIfFree,
    }),
  );
  return null;
}
export function WalletSync() {
  const maybeShowPwaNotification = useLocalNotification();
  const { ready } = useNetworkReady();
  const { config, kv } = useV(Sess.platformAtom);
  const { t } = RM.useTranslation();
  const pushToast = RM.usePushToast();
  const setStatus = RM.useSetStatus();
  const copyText = useCopyText();
  const { formatDisplayedAmountParts } = RM.useDisplayAmounts();
  const overlay = RM.usePaidOverlayCommands();
  const rememberFirstPayment = RW.useRememberFirstPayment();
  const { logPaymentEvent, migrateLegacyPaymentEvents } = RW.usePaymentLog();
  const { defaultMintChoice, defaultMintUrl, suggestDefaultMint } =
    RW.useDefaultMint();
  const { allowTestMints } = RW.useAllowTestMints();
  const currentNpub = useV(Sess.currentNpubAtom);
  const currentNsec = useV(Sess.currentNsecAtom);
  const hydrated = RM.useAccountHydrated();
  const networkEnabled = Boolean(currentNsec) && hydrated && ready;
  const cmds = H.useLinkshuCommands();
  const rCmds = ready ? cmds : null;
  const inv = RW.useWalletInventory();
  const { runQueued, walletOpRunning } = RW.useWalletOps();
  const routeKind = useCurrentRoute()?.kind ?? "";
  const transactions = RM.useTransactionsRepository();
  const contactsRepository = RM.useContactsRepository();
  const contacts = useV(CS.contactsAtom);
  const localMessages = useV(Msg.localMessagesAtom);
  const nav = H.useWalletNavigation();
  const { push } = useNavigate();
  const openChat = cb((id: ContactId) => push({ kind: "chat", id }), [push]);
  eff(() => migrateLegacyPaymentEvents(), [migrateLegacyPaymentEvents]);
  H.useLegacyAcceptedTokenDrain();
  const cashu = RW.useCashuDomain({
    cashuTransfers: inv.transfers,
    walletLoaded: inv.loaded,
  });
  const mintInfo = RW.useMintInfo();
  const mainMintUrl = config.mainMintUrl;
  const recentMessages = useV(Msg.messagesByContactAtom).recentMessages;
  const shared = {
    ...overlay,
    ...mintInfo,
    ...cashu,
    allowTestMints,
    contacts,
    currentNpub,
    currentNsec,
    defaultMintUrl,
    formatDisplayedAmountParts,
    kv,
    logPaymentEvent,
    mainMintUrl,
    nostrMessagesLocal: localMessages,
    nostrMessagesRecent: recentMessages,
    openChat,
    pushToast,
    routeKind,
    runQueued,
    setStatus,
    subscribeReconnect: NO_REC,
    t,
    walletOpRunning,
  };
  RW.useMintInfoWatchers({
    ...shared,
    canRunNetworkWork: ready,
    presetMints,
    walletProofs: inv.proofs,
  });
  RW.useFiatRatesSync(ready, kv);
  RW.usePaymentMintWarmup({
    mintBalances: inv.balances.perMint,
    routeKind,
    warmCashuMint: rCmds?.warmCashuMint ?? null,
  });
  RW.useTransferCleanup({
    ...shared,
    chatMessages: NO_MSG,
    lifecycle: rCmds?.cashuTransferLifecycle ?? null,
    nostrMessagesRecent: NO_MSG,
    walletTransfers: inv.transfers,
  });
  RW.useWalletResumes({
    ...shared,
    online: ready,
    operations: inv.operations,
    resumePendingCashuAutoswapClaims:
      rCmds?.resumePendingCashuAutoswapClaims ?? null,
    resumePendingCashuMelts: rCmds?.resumePendingCashuMelts ?? null,
    transactions,
    visible: ready,
  });
  const { startBackgroundTopup } = RW.useTopupFlow({
    ...shared,
    leaveInvoice: nav.leaveToWallet,
    receivedSatByRequestId: RW.useReceivedSatByRequestId(),
    requestMintUrls: RW.useRequestMintUrls(mainMintUrl),
    resumePendingCashuTopups: rCmds?.resumePendingCashuTopups ?? null,
    startCashuTopup: cmds?.startCashuTopup ?? null,
    topupRecipientNprofile: RW.useOwnNprofile(currentNpub),
  });
  const setOwned = useS(CS.ownedLightningAddressesAtom);
  RW.useNpubCash({
    ...shared,
    copyText,
    defaultMintChoice,
    maybeShowPwaNotification,
    networkEnabled,
    npubCashInfoInFlightRef: ref(false),
    npubCashInfoLoadedAtMsRef: ref(0),
    npubCashInfoLoadedForNpubRef: ref<string | null>(null),
    profileNetworkEnabled: networkEnabled,
    serverUrl: config.npubCash.serverUrl,
    setOwnedProfileLightningAddresses: cb(
      (addresses: string[]) => setOwned((o) => ({ ...o, addresses })),
      [setOwned],
    ),
    setOwnedProfileLightningAddressesLoading: cb(
      (loading: boolean) => setOwned((o) => ({ ...o, loading })),
      [setOwned],
    ),
    suggestDefaultMint,
  });
  H.useForgetTopupInvoiceRequestOffRoute(routeKind);
  RW.useRouteAmountResetEffects({
    ...RW.useLnAddressPayDraft(),
    routeKind,
    setContactPaymentIntent: useS(SW.contactPaymentIntentAtom),
    setPayAmount: useS(SW.payAmountAtom),
  });
  const offerMintMove = H.useMintMoveOffer();
  const reportShortfall = cb(
    (s: RW.Shortfall) =>
      s._tag === "NeedsMintMove"
        ? offerMintMove(s)
        : setStatus(t("payInsufficient")),
    [offerMintMove, setStatus, t],
  );
  const payBase = { ...shared, rememberFirstPayment, reportShortfall };
  const lightning = RW.useLightningPayments({
    ...payBase,
    leaveToWallet: nav.leaveToWallet,
  });
  const findContact = cb(
    (id: string) =>
      paidOverlayContact(contacts.find((c) => (c.id ?? "") === id)),
    [contacts],
  );
  const saveCashuFromText = RW.useSaveCashuFromText({
    ...shared,
    findContact,
    navigate: nav.afterTokenSaved,
    receiveCashuToken: cmds?.receiveCashuToken ?? null,
    setCashuDraft: useS(SW.receiveTokenDraftAtom),
  });
  const openChatId = useOpenChatId();
  const openChatMessages = useV(Msg.chatMessagesAtom(openChatId));
  RMsg.useCashuMessageAutoAccept({
    ...shared,
    autoAcceptedChatMessageIdsRef: ref(new Set<string>()),
    cashuIsBusy: walletOpRunning,
    chatOpen: openChatId !== null,
    chatMessages: openChatMessages,
    getCashuTokenMessageInfo: RW.useCashuTokenMessageInfo(),
    nostrBootstrapReady: networkEnabled,
    saveCashuFromText,
  });
  RW.useInterruptedReceiveRecovery({
    cashuTransfers: inv.transfers,
    messages: recentMessages,
    ready: inv.loaded && networkEnabled && cmds?.receiveCashuToken != null,
    saveCashuFromText,
  });
  RW.useIssuedTokenClaimWatch({
    walletProofs: ready ? inv.proofs : NO_PR,
    walletTransfers: ready ? inv.transfers : NO_TR,
  });
  const recSched = useV(SW.recurringSchedulerAtom);
  const { operations, proofs } = inv;
  const tokenRecovery = RW.useTokenRecovery({
    ...shared,
    ...RW.useOwnerStorage(),
    recoverEnvelopes: cb(
      async () => recSched?.read().recoverEnvelopes(),
      [recSched],
    ),
    walletMints: memo(
      () => [
        ...new Set([
          ...proofs.map((p) => p.mint),
          ...operations.flatMap((o) =>
            o.sourceMint !== null ? [o.mint, o.sourceMint] : [o.mint],
          ),
        ]),
      ],
      [operations, proofs],
    ),
  });
  RW.useDeferredReceiveRetry({
    ...shared,
    deferredCount: operations.filter(LW.isPendingDeferredReceive).length,
    onlineReady: ready,
    resumeDeferredCashuReceives: cmds?.resumeDeferredCashuReceives ?? null,
  });
  const openChatContact = memo(
    () =>
      openChatId === null
        ? null
        : (contacts.find((c) => c.id === openChatId) ?? null),
    [contacts, openChatId],
  );
  const latestLocal = RM.useLatest(localMessages);
  const autoPayLimit = useV(SW.lightningInvoiceAutoPayLimitAtom);
  const paymentRequests = RW.useCashuPaymentRequests({
    ...payBase,
    autoPayLimit,
    chatMessages: openChatMessages,
    latestMessages: cb(() => latestLocal.current, [latestLocal]),
    saveNpubContact: useSaveNpubContact(),
    selectedChatContact: memo(
      () => (openChatContact ? { isUnknownContact: false } : null),
      [openChatContact],
    ),
    selectedContact: openChatContact,
  });
  const offerSettlement = memo(() => makeOfferSettlement(kv), [kv]);
  const settlement = RMsg.useBankPaymentOfferSettlement();
  const publishSettled = settlement.respondToBankPaymentOfferWithGroupState;
  const { settleBankPaymentOffer: payAndPublish } = RW.useContactPayments({
    ...settlement,
    ...payBase,
    respondToBankPaymentOfferWithGroupState: memo(
      () => offerSettlement.recordingDebit(publishSettled),
      [offerSettlement, publishSettled],
    ),
    cashuBalance: inv.balances.spendable,
    contactPayMethod: null,
    openLnAddressPay: noop,
    payAmount: "",
    selectedContact: null,
    setLnAddressPay: noop,
    settleOnlyEnqueuedTokens: true,
  });
  const settleBankPaymentOffer = cb(
    (m: LocalNostrMessage) =>
      offerSettlement.settle(m, payAndPublish, publishSettled),
    [offerSettlement, payAndPublish, publishSettled],
  );
  const lnurlWithdraw = RW.useLnurlWithdraw({
    ...shared,
    startBackgroundTopup,
  });
  const login = useLoginSigners();
  const notBuilt = async () => setStatus(t("screenNotBuilt"));
  const scannedRef = ref<
    (text: string, ep?: Sh.ScanEntryPoint) => Promise<void>
  >(async () => {});
  const scanner = useScanner({
    handleScannedText: cb(
      (text: string, ep?: Sh.ScanEntryPoint) => scannedRef.current(text, ep),
      [],
    ),
    pushToast,
    t,
  });
  const scanEntryPoint = useV(Sh.scanEntryPointAtom);
  const contactScanTarget = useV(contactScanTargetAtom);
  const savedNpub = ref<string | null>(null);
  eff(() => {
    const npub = savedNpub.current;
    const saved = npub
      ? contacts.find((c) => (c.npub ?? "").trim() === npub)
      : undefined;
    if (!saved) return;
    savedNpub.current = null;
    push({ kind: "contact", id: saved.id });
  }, [contacts, push]);
  const handleScannedText = RW.useScannedTextHandler({
    ...shared,
    ...login,
    ...paymentRequests,
    ...lightning,
    closeScan: scanner.closeScan,
    contactsRepository,
    extractCashuTokenFromText: LW.extractCashuTokenFromText,
    lightningInvoiceAutoPayLimit: autoPayLimit,
    lnurlProxyOrigin: config.lnurlProxyOrigin,
    navigate: nav.openScanned,
    onchainSendEnabled: RW.useOnchainTransfersShown(),
    onContactIdentifierScanned:
      routeKind === "contactNew" ? (contactScanTarget?.add ?? null) : null,
    openSavedContact: cb((npub: string) => {
      savedNpub.current = npub;
    }, []),
    requestLightningInvoiceConfirmation: useS(Sh.pendingLightningInvoiceAtom),
    requestLnurlWithdrawConfirmation: useS(Sh.pendingLnurlWithdrawAtom),
    saveCashuFromText,
    scanAcceptsBankPayment:
      scanEntryPoint === "send" || routeKind === "manualPay",
    scanEntryPoint,
  });
  eff(() => {
    scannedRef.current = handleScannedText;
  }, [handleScannedText]);
  RM.useProvideOwnerCommands(SW.walletCommandsAtom, {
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
  RM.useProvideOwnerCommands(Sh.scanCommandsAtom, {
    ...scanner,
    handleScannedText,
  });
  return null;
}
