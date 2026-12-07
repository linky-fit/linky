import { describe, expect, it } from "vitest";
import type { FiatRates } from "../utils/displayAmounts";
import { recurringAmountFromInput } from "./recurringAmount";

const rates: FiatRates = {
  brlPerBtc: 600_000,
  chfPerBtc: 90_000,
  czkPerBtc: 2_000_000,
  eurPerBtc: 100_000,
  fetchedAtMs: 1,
  usdPerBtc: 110_000,
};

describe("recurringAmountFromInput", () => {
  it("fixes the amount in the typed fiat currency, in hundredths", () => {
    expect(
      recurringAmountFromInput({
        amountSat: "7500",
        displayCurrency: "czk",
        displayValue: "150.5",
        fiatRates: rates,
      }),
    ).toEqual({ amount: 15_050, unit: "czk" });
  });

  it("converts a prefilled sat amount to the selected fiat when nothing was typed", () => {
    expect(
      recurringAmountFromInput({
        amountSat: "7500",
        displayCurrency: "czk",
        displayValue: null,
        fiatRates: rates,
      }),
    ).toEqual({ amount: 15_000, unit: "czk" });
  });

  it("stores sats when sats are selected and rejects empty input", () => {
    expect(
      recurringAmountFromInput({
        amountSat: "2100",
        displayCurrency: "sat",
        displayValue: null,
        fiatRates: rates,
      }),
    ).toEqual({ amount: 2_100, unit: "sat" });
    expect(
      recurringAmountFromInput({
        amountSat: "",
        displayCurrency: "sat",
        displayValue: null,
        fiatRates: rates,
      }),
    ).toBeNull();
  });
});
