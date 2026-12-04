import { useRecurringPaymentsScheduler as useCoreRecurringPaymentsScheduler } from "@linky-fit/linky-core/react/wallet/useRecurringPaymentsScheduler";
import { fetchLnurlInvoiceForTarget } from "../../../lnurlPay";
import { acquireWalletWorkGuard } from "@linky-fit/linky/platform/pwaUpdate.web";
import { withTabLockIfFree } from "../../../utils/storage";

export {
  contactDisplayName,
  RECURRING_TICK_INTERVAL_MS,
  type RecurringPaymentsScheduler,
} from "@linky-fit/linky-core/react/wallet/useRecurringPaymentsScheduler";

const isOnline = () =>
  !(typeof navigator !== "undefined" && navigator.onLine === false);

/** A pass when the browser comes back online or the page into view. */
const subscribeWakeups = (wake: () => void) => {
  const onVisible = () => {
    if (document.visibilityState === "visible") wake();
  };
  window.addEventListener("online", wake);
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    window.removeEventListener("online", wake);
    document.removeEventListener("visibilitychange", onVisible);
  };
};

/** `useRecurringPaymentsScheduler` over the browser's tab locks, update guard, LNURL proxy and wake-ups. */
export const useRecurringPaymentsScheduler = (
  params: Omit<
    Parameters<typeof useCoreRecurringPaymentsScheduler>[0],
    | "acquireWalletWorkGuard"
    | "fetchLnurlInvoice"
    | "isOnline"
    | "subscribeWakeups"
    | "withTabLockIfFree"
  >,
) =>
  useCoreRecurringPaymentsScheduler({
    ...params,
    acquireWalletWorkGuard,
    fetchLnurlInvoice: fetchLnurlInvoiceForTarget,
    isOnline,
    subscribeWakeups,
    withTabLockIfFree,
  });
