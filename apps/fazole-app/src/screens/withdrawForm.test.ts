import { encodeNpub } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { describe, expect, it } from "vitest";
import { readWithdrawForm } from "./withdrawForm";

const npub = encodeNpub(makeIdentity().pubkey);
const idle = { kind: "idle" } as const;

describe("the withdraw amount", () => {
  it("prices crowns in sats at the rate, rounding up", () => {
    const form = readWithdrawForm(npub, idle, "25", false, {
      unit: "czk",
      czkPerBtc: 2_500_000,
    });
    expect(form.amountSats).toBe(1_000);
    expect(form.ready).toBe(true);
  });

  it("refuses an amount the unit cannot read", () => {
    expect(
      readWithdrawForm(npub, idle, "25,5", false, { unit: "sat" }).ready,
    ).toBe(false);
    expect(
      readWithdrawForm(npub, idle, "25,5", false, {
        unit: "czk",
        czkPerBtc: 2_500_000,
      }).amountSats,
    ).toBe(1_020);
  });
});
