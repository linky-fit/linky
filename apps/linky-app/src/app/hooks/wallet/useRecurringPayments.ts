import type { PlanSendMintArgs } from "@linky-fit/linkshu";
import { useProvideOwnerCommands } from "@linky-fit/linky-core/react/useProvideOwnerCommands";
import type { Translate } from "@linky-fit/linky-core/i18n/index";
import type {
  DisplayAmountParts,
  FiatRates,
} from "@linky-fit/linky-core/utils/displayAmounts";
import type { PaidOverlayDetails } from "@linky-fit/linky-core/lib/paidOverlay";
import type { CashuEnvelopes } from "@linky-fit/linky-core/state/linkshu/commands";
import { logPayStep } from "@linky-fit/linky-core/state/wallet/paymentLog";
import { recurringSchedulerAtom } from "@linky-fit/linky-core/state/wallet/recurring";
import type { ChatWrites } from "@linky-fit/linky-core/state/messages/chatWrites";
import type {
  ContactRowLike,
  LocalNostrMessage,
  LoggedPaymentEventParams,
} from "@linky-fit/linky-core/types/appTypes";
import { useRecurringPaymentOrders } from "@linky-fit/linky-core/react/wallet/useRecurringPaymentOrders";
import { useRecurringPaymentsScheduler } from "../payments/useRecurringPaymentsScheduler";
import { useRecurringReminderSync } from "@linky-fit/linky/platform/useRecurringReminderSync.web";
import { useSendTokenMessage } from "@linky-fit/linky-core/react/messages/useSendTokenMessage";
import {
  useAccountHydrated,
  useRecurringPaymentsRepository,
} from "@linky-fit/linky-core/react/useLinksync";

interface UseRecurringPaymentsParams {
  dismissPaymentSending: () => void;
  chat: Pick<
    ChatWrites,
    "appendLocalNostrMessage" | "updateLocalNostrMessage"
  > & {
    readonly nostrMessagesLocal: readonly LocalNostrMessage[];
  };
  contacts: readonly ContactRowLike[];
  currentNpub: string | null;
  currentNsec: string | null;
  envelopes: CashuEnvelopes | null;
  fiatRates: FiatRates | null;
  formatDisplayedAmountParts: (amountSat: number) => DisplayAmountParts;
  logPaymentEvent: (event: LoggedPaymentEventParams) => void;
  maybeShowPwaNotification: (
    title: string,
    body: string,
    tag?: string,
  ) => Promise<void>;
  mintBalances: PlanSendMintArgs["balances"];
  pushToast: (message: string) => void;
  showPaidOverlay: (title: string, details: PaidOverlayDetails) => void;
  showPaymentSending: (details: PaidOverlayDetails) => void;
  t: Translate;
  /** The wallet can pay; reminders for due payments wait for it. */
  walletReady: boolean;
}

/**
 * Recurring payments: the scheduler, which screens reach through
 * `recurringSchedulerAtom`, and the due-payment reminders.
 */

const loadPushNotifications = () => import("../../../utils/pushNotifications");

export const useRecurringPayments = ({
  chat,
  contacts,
  currentNpub,
  currentNsec,
  dismissPaymentSending,
  envelopes,
  fiatRates,
  formatDisplayedAmountParts,
  logPaymentEvent,
  maybeShowPwaNotification,
  mintBalances,
  pushToast,
  showPaidOverlay,
  showPaymentSending,
  t,
  walletReady,
}: UseRecurringPaymentsParams) => {
  const repository = useRecurringPaymentsRepository();
  const sendTokenMessage = useSendTokenMessage({
    ...chat,
    currentNpub,
    logPayStep,
  });
  const scheduler = useRecurringPaymentsScheduler({
    contacts,
    dismissPaymentSending,
    envelopes,
    fiatRates,
    formatDisplayedAmountParts,
    hydrated: useAccountHydrated(),
    logPaymentEvent,
    maybeShowPwaNotification,
    mintBalances,
    pushToast,
    repository,
    sendTokenMessage,
    showPaidOverlay,
    showPaymentSending,
    t,
  });
  useProvideOwnerCommands(recurringSchedulerAtom, scheduler);
  useRecurringReminderSync({
    currentNsec,
    enabled: walletReady,
    loadPush: loadPushNotifications,
    orders: useRecurringPaymentOrders(),
  });

  return { recoverEnvelopes: scheduler.recoverEnvelopes };
};
