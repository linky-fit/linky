import { vi } from "vitest";
import type * as Shell from "@linky-fit/linky-core/react/shell";
import type { PushToast } from "@linky-fit/linky-core/state/shell/toasts";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import {
  applyAmountInputKey,
  applyAmountInputKeyWithDraft,
} from "@linky-fit/linky-core/utils/displayAmounts";

export const shellHooksMock = (
  o: { pushToast?: PushToast } = {},
): typeof Shell => {
  const amt = {
    displayCurrency: "sat" as const,
    fiatRates: null,
    lang: "en" as const,
  };
  const [cycle, setStatus, pushToast] = [
    vi.fn(),
    vi.fn(),
    o.pushToast ?? vi.fn(),
  ];
  const overlay = {
    dismissPaymentSending: vi.fn(),
    showPaidOverlay: vi.fn(),
    showPaymentSending: vi.fn(),
  };
  const displayAmounts = {
    applyAmountInputKey: (c: string, k: string) =>
      applyAmountInputKey(c, k, amt),
    applyAmountInputKeyWithDraft: (c: string, d: string | null, k: string) =>
      applyAmountInputKeyWithDraft(c, d, k, amt, false),
    decimalAmountInputEnabled: false,
    decimalAmountInputKeyVisible: false,
    displayCurrency: "sat" as const,
    displayUnit: "sat",
    fiatRates: null,
    formatDisplayedAmountParts: (n: number) => ({
      approxPrefix: "",
      amountText: String(n),
      unitLabel: "sat",
    }),
    formatDisplayedAmountText: (n: number) => `${n} sat`,
  };
  return {
    useTranslation: () => ({ lang: "en", t: (k: I18nKey) => k }),
    useDisplayAmounts: () => displayAmounts,
    useDisplayCurrencyCycle: () => ({
      allowedDisplayCurrencies: ["sat"],
      cycleDisplayCurrency: cycle,
    }),
    useSetStatus: () => setStatus,
    usePushToast: () => pushToast,
    usePaidOverlayCommands: () => overlay,
  };
};
