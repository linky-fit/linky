import { parseBankPayment } from "@linky-fit/proxy-payment";
import { describe, expect, it } from "vitest";
import {
  applyBankPaymentEdits,
  buildSpdRows,
  clampOfferDelaySec,
  createDraftFields,
  getInitialOfferContactKeys,
  getSpdAmountSat,
  parseSpdAmount,
} from "./bankPaymentForm";

const SPD = "SPD*1.0*ACC:CZ6508000000192000145399*AM:250*CC:CZK*X-VS:42";
const rates = {
  brlPerBtc: 500_000,
  chfPerBtc: 80_000,
  czkPerBtc: 2_500_000,
  eurPerBtc: 100_000,
  fetchedAtMs: 1,
  usdPerBtc: 100_000,
};
const t = (key: string) => key;

describe("bank payment form", () => {
  it("reads the amount with a comma or spaces, and only when positive", () => {
    expect(parseSpdAmount("1 250,50")).toBe(1250.5);
    expect(parseSpdAmount("0")).toBeNull();
    expect(parseSpdAmount("abc")).toBeNull();
  });

  it("converts the transfer to sats at the currency's rate", () => {
    const payment = parseBankPayment(SPD);
    expect(getSpdAmountSat(payment, rates)).toBe(10_000);
    expect(getSpdAmountSat(payment, null)).toBeNull();
  });

  it("lists the filled fields with the domestic account format", () => {
    expect(buildSpdRows(parseBankPayment(SPD), t)).toEqual([
      { key: "ACC", label: "spdPaymentAccount", value: "19-2000145399/0800" },
      { key: "X-VS", label: "spdPaymentVariableSymbol", value: "42" },
    ]);
  });

  it("re-encodes an edit and maps a bad field to its message", () => {
    const payment = parseBankPayment(SPD);
    const fields = { ...createDraftFields(payment), AM: "300" };
    expect(applyBankPaymentEdits(payment, fields).payment?.fields["AM"]).toBe(
      "300",
    );
    expect(
      applyBankPaymentEdits(payment, { ...fields, ACC: "123" }).error,
    ).toEqual({ field: "ACC", key: "spdPaymentInvalidAccount" });
  });

  it("starts with the first contacts and clamps the stagger delay", () => {
    expect(
      getInitialOfferContactKeys([{ id: "a" }, { id: "b" }, { id: "c" }], 2),
    ).toEqual(["id:a", "id:b"]);
    expect(clampOfferDelaySec(99)).toBe(30);
    expect(clampOfferDelaySec(Number.NaN)).toBe(0);
  });
});
