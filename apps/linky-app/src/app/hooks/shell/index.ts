import { useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import {
  useDisplayAmounts,
  useDisplayCurrencyCycle,
} from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  usePaidOverlayCommands,
  usePushToast,
  useSetStatus,
} from "@linky-fit/linky-core/react/shell";
import { writeClipboardText } from "../../../platform/clipboard";
import { paidOverlayAtom } from "@linky-fit/linky-core/state/shell/paidOverlay";

// The page-facing shell: copy, amounts, statuses, toasts and the paid
// overlay. Screens import these from this module, so tests mock it once.

export { useTranslation };
export { usePaidOverlayCommands, usePushToast, useSetStatus };
export { useDisplayAmounts, useDisplayCurrencyCycle };

export const useCopyText = (): ((value: string) => Promise<void>) => {
  const pushToast = usePushToast();
  const { t } = useTranslation();
  return React.useCallback(
    async (value: string) => {
      try {
        const copied = await writeClipboardText(value);
        pushToast(t(copied ? "copiedToClipboard" : "copyFailed"));
      } catch {
        pushToast(t("copyFailed"));
      }
    },
    [pushToast, t],
  );
};

/** The paid overlay as the layout renders it. */
export const usePaidOverlay = () => {
  const overlay = useAtomValue(paidOverlayAtom);
  return {
    paidOverlayDetails: overlay?.details ?? null,
    paidOverlayId: overlay?.id ?? 0,
    paidOverlayIsOpen: overlay !== null,
    paidOverlayPhase: overlay?.phase ?? "done",
    paidOverlayTitle: overlay?.title ?? null,
  };
};
