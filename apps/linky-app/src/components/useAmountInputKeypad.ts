import {
  useAmountInputKeypad as useCoreAmountInputKeypad,
  type UseAmountInputKeypadParams,
} from "@linky-fit/linky-core/react/wallet/useAmountInputKeypad";
import { useDisplayAmounts } from "../app/hooks/shell";
import { readClipboardText } from "../platform/clipboard";

export type { AmountInput } from "@linky-fit/linky-core/react/wallet/useAmountInputKeypad";

/** `useAmountInputKeypad` in the display unit, pasting from this shell's clipboard. */
export const useAmountInputKeypad = (
  params: Omit<
    UseAmountInputKeypadParams,
    "displayAmounts" | "readClipboardText"
  >,
) =>
  useCoreAmountInputKeypad({
    ...params,
    displayAmounts: useDisplayAmounts(),
    readClipboardText,
  });
