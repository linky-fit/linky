import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import type { PaidOverlayDetails } from "../lib/paidOverlay";
import { paidOverlayCommandsAtom } from "../state/shell/paidOverlay";
import { statusAtom } from "../state/shell/status";
import { toastCommandsAtom } from "../state/shell/toasts";
import { useTranslation } from "./useTranslation";

export { useTranslation };

/** Reports a status line, shown as a toast. */
export const useSetStatus = () => useAtomSet(statusAtom);

export const usePushToast = () => useAtomValue(toastCommandsAtom).pushToast;

/** Opens and settles the paid overlay; `showPaidOverlay` titles it "Paid" unless told otherwise. */
export const usePaidOverlayCommands = () => {
  const commands = useAtomValue(paidOverlayCommandsAtom);
  const { t } = useTranslation();
  const showPaidOverlay = React.useCallback(
    (title?: string, details?: PaidOverlayDetails) =>
      commands.showPaid(title ?? t("paid"), details ?? null),
    [commands, t],
  );
  return {
    dismissPaymentSending: commands.dismissPaymentSending,
    showPaidOverlay,
    showPaymentSending: commands.showPaymentSending,
  };
};

export { useDisplayAmounts, useDisplayCurrencyCycle } from "./displayAmounts";
