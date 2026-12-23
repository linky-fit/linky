import React from "react";
import type { useDisplayAmounts } from "../displayAmounts";
import {
  getDisplayFractionDigits,
  type DisplayCurrency,
} from "../../utils/displayAmounts";

interface AmountInputDraft {
  amountSat: string;
  displayCurrency: string;
  displayValue: string;
}

export interface UseAmountInputKeypadParams {
  amount: string;
  /** The display unit and the keypad's input rules for it. */
  displayAmounts: Pick<
    ReturnType<typeof useDisplayAmounts>,
    | "applyAmountInputKeyWithDraft"
    | "decimalAmountInputKeyVisible"
    | "displayCurrency"
  >;
  /** What the keypad shows for the initial `amount` while the app displays `currency`, when known exactly. */
  initialDisplay?: { currency: DisplayCurrency; value: string } | null;
  onAmountChange: (amount: string) => void;
  /** The clipboard's text, or null when it may not be read. */
  readClipboardText: () => Promise<string | null>;
}

export interface AmountInput {
  decimalKeyEnabled: boolean;
  inputDisplayValue: string | null;
  onKeyPress: (key: string) => void;
  pasteFromClipboard: () => Promise<boolean>;
}

/** The clipboard text as keypad input, or null; `fractionDigits` 0 accepts whole numbers only. */
export const normalizePastedAmountInput = (
  value: string,
  fractionDigits: number,
): string | null => {
  const normalized = value.trim().replace(",", ".");
  const pattern =
    fractionDigits > 0
      ? new RegExp(`^\\d+(?:\\.\\d{0,${fractionDigits}})?$`)
      : /^\d+$/;
  return pattern.test(normalized) ? normalized : null;
};

export const useAmountInputKeypad = ({
  amount,
  displayAmounts: {
    applyAmountInputKeyWithDraft,
    decimalAmountInputKeyVisible,
    displayCurrency,
  },
  initialDisplay = null,
  onAmountChange,
  readClipboardText,
}: UseAmountInputKeypadParams): AmountInput => {
  const [draft, setDraft] = React.useState<AmountInputDraft | null>(() =>
    initialDisplay === null
      ? null
      : {
          amountSat: amount,
          displayCurrency: initialDisplay.currency,
          displayValue: initialDisplay.value,
        },
  );
  // Without decimals the amount shows converted from sats, so the keys edit that number.
  const currentDisplayValue =
    decimalAmountInputKeyVisible &&
    draft?.amountSat === amount &&
    draft.displayCurrency === displayCurrency
      ? draft.displayValue
      : null;

  const onKeyPress = React.useCallback(
    (key: string) => {
      const result = applyAmountInputKeyWithDraft(
        amount,
        currentDisplayValue,
        key,
      );
      if (!result.accepted) return;
      setDraft({
        amountSat: result.amountSat,
        displayCurrency,
        displayValue: result.displayValue,
      });
      onAmountChange(result.amountSat);
    },
    [
      amount,
      applyAmountInputKeyWithDraft,
      currentDisplayValue,
      displayCurrency,
      onAmountChange,
    ],
  );

  const pasteFromClipboard = React.useCallback(async () => {
    const clipboardText = await readClipboardText();
    if (clipboardText === null) return false;

    const pastedAmount = normalizePastedAmountInput(
      clipboardText,
      decimalAmountInputKeyVisible
        ? getDisplayFractionDigits(displayCurrency)
        : 0,
    );
    if (pastedAmount === null) return false;

    let result = { accepted: true, amountSat: "", displayValue: "" };
    for (const key of pastedAmount) {
      result = applyAmountInputKeyWithDraft(
        result.amountSat,
        result.displayValue,
        key,
      );
    }

    setDraft({
      amountSat: result.amountSat,
      displayCurrency,
      displayValue: result.displayValue,
    });
    onAmountChange(result.amountSat);
    return true;
  }, [
    applyAmountInputKeyWithDraft,
    decimalAmountInputKeyVisible,
    displayCurrency,
    onAmountChange,
    readClipboardText,
  ]);

  return {
    decimalKeyEnabled: decimalAmountInputKeyVisible,
    inputDisplayValue: currentDisplayValue,
    onKeyPress,
    pasteFromClipboard,
  };
};
