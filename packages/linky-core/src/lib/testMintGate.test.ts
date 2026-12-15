import {
  MintBalance,
  MintUrl,
  NonNegativeAmount,
  WalletBalances,
} from "@linky-fit/linkshu";
import { describe, expect, it } from "vitest";
import { visibleWalletBalances } from "./testMintGate";

const balance = (mint: string, amount: number) =>
  new MintBalance({
    mint: MintUrl.make(mint),
    amount: NonNegativeAmount.make(amount),
  });

const balances = new WalletBalances({
  total: NonNegativeAmount.make(700),
  spendable: NonNegativeAmount.make(500),
  perMint: [
    balance("http://localhost:3338", 500),
    balance("https://cashu.cz", 150),
    balance("https://kashu.me", 50),
  ],
});

describe("visibleWalletBalances", () => {
  it("keeps an untrusted mint out of totals, spending and payment selection", () => {
    const visible = visibleWalletBalances(balances, true, ["https://kashu.me"]);
    expect(visible.perMint).toEqual([balance("https://kashu.me", 50)]);
    expect(visible.total).toBe(50);
    expect(visible.spendable).toBe(50);
    expect(visibleWalletBalances(balances, true, [])).toMatchObject({
      total: 0,
      spendable: 0,
      perMint: [],
    });
  });

  it("drops test mints and recomputes total and spendable", () => {
    const visible = visibleWalletBalances(balances, false);
    expect(visible.perMint.map((entry) => entry.mint)).toEqual([
      "https://cashu.cz",
      "https://kashu.me",
    ]);
    expect(visible.total).toBe(200);
    expect(visible.spendable).toBe(150);
  });
});
