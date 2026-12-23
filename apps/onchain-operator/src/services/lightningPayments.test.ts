import {
  Bolt11Invoice,
  MeltCost,
  MeltReceipt,
  MintUrl,
  QuoteId,
  type MeltError,
} from "@linky-fit/linkshu";
import { Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import type { LightningTarget, MintFunds } from "../domain/wallet";
import { nowSeconds } from "../utils/time";
import { createLightningPayments } from "./lightningPayments";
import { fakeWallet, testMint } from "./testing/fakes";
import type { Wallet } from "./wallet";

const mint = MintUrl.make(testMint);
const quoteId = QuoteId.make("quote-1");
const invoice = Bolt11Invoice.make("lnbcrt1000n1fake");
const fresh: LightningTarget = {
  kind: "invoice",
  invoice,
  amountSats: 100,
  expiresAtSec: nowSeconds() + 600,
};
const funds = (sats: number): MintFunds => ({ mint, sats });

const costOf = (amount: number, maxTotal: number) =>
  Schema.decodeUnknownSync(MeltCost)({
    quote: { quoteId, mint, amount, feeReserve: 2, expiresAt: null },
    inputFee: maxTotal - amount - 2,
    maxTotal,
    spendable: maxTotal,
  });

const receipt = Schema.decodeUnknownSync(MeltReceipt)({
  mint,
  quoteId,
  paidAmount: 100,
  feeReserve: 2,
  feePaid: 1,
  changeAmount: 1,
  serviceFee: 1,
});

/** A wallet whose melts answer as given; it records what it priced and paid. */
const walletWith = (melts: {
  readonly melt?: () => Result.Result<MeltReceipt, MeltError>;
  readonly resume?: Wallet["resumeMelts"];
}) => {
  const priced: Bolt11Invoice[] = [];
  const paid: { cost: MeltCost; invoice: Bolt11Invoice }[] = [];
  const wallet: Wallet = {
    ...fakeWallet().wallet,
    priceMelt: async (_mint, invoice) => {
      priced.push(invoice);
      return Result.succeed(costOf(100, 103));
    },
    melt: async (cost, invoice) => {
      paid.push({ cost, invoice });
      return melts.melt?.() ?? Result.succeed(receipt);
    },
    resumeMelts: melts.resume ?? (async () => []),
  };
  return { wallet, priced, paid };
};

describe("quoting a Lightning payment", () => {
  it("refuses an expired invoice before asking the mint", async () => {
    const { wallet, priced } = walletWith({});
    const quoted = await createLightningPayments({ wallet }).quote(
      { ...fresh, expiresAtSec: nowSeconds() - 1 },
      funds(500),
      100,
    );
    expect(quoted).toEqual(Result.fail({ reason: "invoiceExpired" }));
    expect(priced).toEqual([]);
  });

  it("refuses when the mint's balance does not cover the fees too", async () => {
    const { wallet } = walletWith({});
    const quoted = await createLightningPayments({ wallet }).quote(
      fresh,
      funds(102),
      100,
    );
    expect(quoted).toEqual(
      Result.fail({ reason: "insufficientFunds", needed: 103, available: 102 }),
    );
  });
});

describe("paying a confirmed quote", () => {
  const quoteWith = async (wallet: Wallet) => {
    const payments = createLightningPayments({ wallet });
    return {
      payments,
      quote: Result.getOrThrow(await payments.quote(fresh, funds(500), 100)),
    };
  };

  it("melts the quoted invoice, never above the confirmed total", async () => {
    const { wallet, paid } = walletWith({});
    const { payments, quote } = await quoteWith(wallet);
    expect(await payments.pay(quote)).toEqual(
      Result.succeed({ status: "paid", receipt }),
    );
    expect(paid).toEqual([{ cost: quote.cost, invoice }]);
  });
});
