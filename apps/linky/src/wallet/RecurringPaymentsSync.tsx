import { decodeNpub } from "@linky-fit/linkstr";
import { Exit } from "effect";
import { normalizeMintUrl } from "@linky-fit/linky-core/utils/mint";
import {
  useLinkstrCommands,
  useAtomSuspense,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import { makeLnurlInvoiceFetcher } from "@linky-fit/linky-core/lib/lnurlPay";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useSendTokenMessage } from "@linky-fit/linky-core/react/messages/useSendTokenMessage";
import {
  usePaidOverlayCommands,
  usePushToast,
} from "@linky-fit/linky-core/react/shell";
import {
  useAccountHydrated,
  useRecurringPaymentsRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { useProvideOwnerCommands } from "@linky-fit/linky-core/react/useProvideOwnerCommands";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useRecurringPaymentsScheduler } from "@linky-fit/linky-core/react/wallet/useRecurringPaymentsScheduler";
import { useWalletInventory } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { usePaymentLog } from "@linky-fit/linky-core/react/wallet/useWalletStorage";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { chatWritesAtom } from "@linky-fit/linky-core/state/messages/chatWrites";
import { localMessagesAtom } from "@linky-fit/linky-core/state/messages/readModel";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { logPayStep } from "@linky-fit/linky-core/state/wallet/paymentLog";
import { recurringSchedulerAtom } from "@linky-fit/linky-core/state/wallet/recurring";
import { useMemo } from "react";
import { runsWhileHidden, subscribeWakeups } from "../platform/wakeups";
import { useNetworkReady } from "../shell/useNetworkReady";
import { useLinkshuCommands } from "./useLinkshuCommands";
import { useLocalNotification } from "../push/useLocalNotification";

const NO_GUARD = async () => () => {};

/**
 * Pays due recurring payment runs while the device is online, a run overdue
 * since the last time on the first pass: on the web in a hidden tab too, as
 * the Vite app does, with a pass whenever the browser comes back online or
 * the page into view; on a phone while the app is in the foreground, with a
 * pass each time it returns there. The run's envelope at the order's mint
 * keeps this and any other device or app from paying a run twice; screens
 * reach the scheduler through `recurringSchedulerAtom`.
 */
export function RecurringPaymentsSync() {
  const showLocalNotification = useLocalNotification();
  const { ready } = useNetworkReady();
  const { config, lifecycle } = useAtomValue(platformAtom);
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const { fiatRates, formatDisplayedAmountParts } = useDisplayAmounts();
  const { dismissPaymentSending, showPaidOverlay, showPaymentSending } =
    usePaidOverlayCommands();
  const { logPaymentEvent } = usePaymentLog();
  const chatWrites = useAtomSuspense(chatWritesAtom).value;
  const commands = useLinkshuCommands();
  const sendTokenMessage = useSendTokenMessage({
    appendLocalNostrMessage: chatWrites.appendLocalNostrMessage,
    currentNpub: useAtomValue(currentNpubAtom),
    logPayStep,
    nostrMessagesLocal: useAtomValue(localMessagesAtom),
    updateLocalNostrMessage: chatWrites.updateLocalNostrMessage,
  });
  const { fetchPeerPreferences } = useLinkstrCommands();
  const inventory = useWalletInventory();
  const scheduler = useRecurringPaymentsScheduler({
    cashuRouteAvailable: async (npub, mint) => {
      const peer = decodeNpub(npub);
      if (!peer) return false;
      const prefs = await fetchPeerPreferences(peer);
      if (Exit.isFailure(prefs)) return false;
      const { dmRelays, satMints } = prefs.value;
      return (
        dmRelays.length > 0 &&
        (satMints === null ||
          satMints.some(
            (url) => normalizeMintUrl(url) === normalizeMintUrl(mint),
          ))
      );
    },
    acquireWalletWorkGuard: lifecycle.acquireWalletWorkGuard ?? NO_GUARD,
    contacts: useAtomValue(contactsAtom),
    dismissPaymentSending,
    envelopes:
      ready || runsWhileHidden ? (commands?.cashuEnvelopes ?? null) : null,
    fetchLnurlInvoice: useMemo(
      () => makeLnurlInvoiceFetcher(config.lnurlProxyOrigin),
      [config.lnurlProxyOrigin],
    ),
    fiatRates,
    formatDisplayedAmountParts,
    // A payment due during a restore must not find the wallet still unread.
    hydrated: useAccountHydrated() && inventory.loaded,
    isOnline: lifecycle.isOnline,
    logPaymentEvent,
    maybeShowPwaNotification: showLocalNotification,
    mintBalances: inventory.balances.perMint,
    pushToast,
    repository: useRecurringPaymentsRepository(),
    sendTokenMessage,
    showPaidOverlay,
    showPaymentSending,
    subscribeWakeups,
    t,
    withTabLockIfFree: lifecycle.withTabLockIfFree,
  });
  useProvideOwnerCommands(recurringSchedulerAtom, scheduler);
  return null;
}
