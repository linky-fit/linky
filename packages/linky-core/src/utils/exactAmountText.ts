import type { Lang } from "../i18n/index";
import {
  formatDisplayAmountParts,
  formatDisplayAmountText,
  isFiatDisplayCurrency,
  type DisplayCurrency,
  type FiatRates,
} from "./displayAmounts";

export const makeExactAmountText = ({
  displayCurrency,
  fiatRates,
  formatDisplayedAmountText,
  lang,
}: {
  readonly displayCurrency: DisplayCurrency;
  readonly fiatRates: FiatRates | null;
  readonly formatDisplayedAmountText: (amountSat: number) => string;
  readonly lang: Lang;
}) => {
  const satOptions = { displayCurrency: "sat", fiatRates: null, lang } as const;
  const sats = (n: number) => formatDisplayAmountText(n, satOptions);
  const fiat = (n: number): string | null =>
    isFiatDisplayCurrency(displayCurrency) && fiatRates !== null
      ? formatDisplayedAmountText(n)
      : null;
  return {
    sats,
    satParts: (n: number) => formatDisplayAmountParts(n, satOptions),
    btc: (n: number) =>
      formatDisplayAmountText(n, {
        displayCurrency: "btc",
        fiatRates: null,
        lang,
      }),
    fiat,
    exact: (n: number) => {
      const f = fiat(n);
      return f === null ? formatDisplayedAmountText(n) : `${sats(n)} (${f})`;
    },
  };
};
