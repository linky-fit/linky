import { describe, expect, it } from "vitest";
import {
  applyAmountInputKeyWithDraft,
  formatDisplayAmountParts,
  type DisplayAmountOptions,
} from "./displayAmounts";

const fiatRates = {
  brlPerBtc: 300_000,
  chfPerBtc: 45_000,
  czkPerBtc: 1_000_000,
  eurPerBtc: 46_000,
  fetchedAtMs: 0,
  usdPerBtc: 50_000,
};

describe("formatDisplayAmountParts", () => {
  it("masks all amounts in hidden mode", () => {
    expect(
      formatDisplayAmountParts(123456, {
        displayCurrency: "hidden",
        fiatRates,
        lang: "cs",
      }),
    ).toMatchObject({
      amountText: "*****",
      approxPrefix: "",
      unitLabel: "",
    });
  });
});

describe("applyAmountInputKeyWithDraft", () => {
  it("preserves and converts two decimal places for fiat input", () => {
    const options: DisplayAmountOptions = {
      displayCurrency: "usd",
      fiatRates,
      lang: "en",
    };
    let amountSat = "";
    let displayValue: string | null = null;

    for (const key of ["1", "2", ".", "3", "4", "5"]) {
      const result = applyAmountInputKeyWithDraft(
        amountSat,
        displayValue,
        key,
        options,
        true,
      );
      amountSat = result.amountSat;
      displayValue = result.displayValue;
    }

    expect(displayValue).toBe("12.34");
    expect(amountSat).toBe("24680");
  });

  it("continues a sat amount as its exact bitcoin value", () => {
    const result = applyAmountInputKeyWithDraft(
      "100000",
      null,
      "5",
      { displayCurrency: "btc", fiatRates: null, lang: "en" },
      true,
    );

    expect(result.displayValue).toBe("0.0015");
    expect(result.amountSat).toBe("150000");
  });
});
