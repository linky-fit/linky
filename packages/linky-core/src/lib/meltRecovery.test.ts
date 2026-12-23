import {
  Amount,
  MeltReceipt,
  MeltResumeResult,
  MintUrl,
  NonNegativeAmount,
  OperationId,
  PaymentPreimage,
  QuoteId,
  StoredOperation,
} from "@linky-fit/linkshu";
import { Schema } from "effect";
import { assert, describe, expect, it } from "vitest";
import {
  meltTransactionPatch,
  settledMeltOfOperation,
  settledMeltOfResult,
  settledRowPatch,
} from "./meltRecovery";

const PREIMAGE = PaymentPreimage.make("5e".repeat(32));

const result = (
  status: MeltResumeResult["status"],
  feePaid = 0,
  receipt: { swapFee?: NonNegativeAmount; preimage?: PaymentPreimage } = {},
): MeltResumeResult =>
  new MeltResumeResult({
    quoteId: QuoteId.make("quote-1"),
    mint: MintUrl.make("https://mint.example"),
    operationId: OperationId.make("op-1"),
    amount: Amount.make(40),
    status,
    receipt:
      status === "paid"
        ? new MeltReceipt({
            mint: MintUrl.make("https://mint.example"),
            quoteId: QuoteId.make("quote-1"),
            paidAmount: Amount.make(40),
            feeReserve: NonNegativeAmount.make(2),
            feePaid: NonNegativeAmount.make(feePaid),
            changeAmount: NonNegativeAmount.make(2 - feePaid),
            ...receipt,
          })
        : null,
  });

describe("meltTransactionPatch", () => {
  it("omits a zero fee, which the transaction schema rejects", () => {
    expect(meltTransactionPatch(result("paid"))).toEqual({
      status: "ok",
      amount: 40,
    });
  });

  it("counts the funding swap's fee, as a payment settled at once does", () => {
    const swapFee = NonNegativeAmount.make(3);
    expect(meltTransactionPatch(result("paid", 1, { swapFee }))).toEqual({
      status: "ok",
      amount: 40,
      fee: 4,
    });
  });

  it("leaves an unsettled melt alone", () => {
    expect(meltTransactionPatch(result("pending"))).toBeNull();
    expect(meltTransactionPatch(result("unresolved"))).toBeNull();
  });
});

describe("settledMeltOfOperation", () => {
  it("knows the fee an operation closed elsewhere synced", () => {
    const paid = (fees: { feePaid?: number; swapFee?: number }) =>
      settledMeltOfOperation(
        Schema.decodeUnknownSync(StoredOperation)({
          id: "op-1",
          kind: "melt",
          status: "paid",
          mint: "https://mint.example",
          unit: "sat",
          keysetId: null,
          amount: 40,
          feeReserve: 2,
          inputsTotal: 43,
          quoteId: "quote-1",
          invoice: null,
          sourceMint: null,
          counter: null,
          locked: null,
          expiresAt: null,
          createdAt: 1_700_000_000,
          tokenText: null,
          error: null,
          ...fees,
        }),
      )?.patch;

    expect(paid({ feePaid: 1, swapFee: 2 })).toEqual({
      status: "ok",
      amount: 40,
      fee: 3,
    });
    expect(paid({})).toEqual({ status: "ok", amount: 40 });
  });
});

describe("settledRowPatch", () => {
  const row = {
    detailsJson: JSON.stringify({
      lightningInvoice: "lnbc1",
      meltQuoteId: "quote-1",
    }),
  };
  const patchFor = (resumed: MeltResumeResult) => {
    const melt = settledMeltOfResult(resumed);
    assert(melt !== null);
    return settledRowPatch(row, melt);
  };

  it("adds the preimage to the details the pending row holds", () => {
    const { detailsJson } = patchFor(result("paid", 0, { preimage: PREIMAGE }));
    expect(JSON.parse(detailsJson ?? "")).toEqual({
      lightningInvoice: "lnbc1",
      meltQuoteId: "quote-1",
      lightningPreimage: PREIMAGE,
    });
  });

  it.each([null, "{"])(
    "never replaces details that have not fully synced (%s)",
    (detailsJson) => {
      const melt = settledMeltOfResult(
        result("paid", 0, { preimage: PREIMAGE }),
      );
      assert(melt !== null);
      expect(settledRowPatch({ detailsJson }, melt)).toEqual({
        status: "ok",
        amount: 40,
      });
    },
  );

  it("leaves the details alone when the mint named no preimage", () => {
    expect(patchFor(result("paid"))).toEqual({ status: "ok", amount: 40 });
  });
});
