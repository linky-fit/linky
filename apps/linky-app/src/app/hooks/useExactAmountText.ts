import React from "react";
import { makeExactAmountText } from "@linky-fit/linky-core/utils/exactAmountText";
import { useDisplayAmounts, useTranslation } from "./shell";

/** Exact amounts in the user's display unit; `makeExactAmountText` says which is which. */
export const useExactAmountText = () => {
  const { lang } = useTranslation();
  const { displayCurrency, fiatRates, formatDisplayedAmountText } =
    useDisplayAmounts();
  return React.useMemo(
    () =>
      makeExactAmountText({
        displayCurrency,
        fiatRates,
        formatDisplayedAmountText,
        lang,
      }),
    [displayCurrency, fiatRates, formatDisplayedAmountText, lang],
  );
};
