import {
  Amount,
  MeltReceipt,
  MeltResumeResult,
  MintUrl,
  NonNegativeAmount,
  QuoteId,
  OperationId,
} from "@linky-fit/linkshu";
import { describe, expect, it } from "vitest";
import { meltTransactionPatch } from "./meltRecovery";

const result = (
  status: MeltResumeResult["status"],
  feePaid = 0,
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

  it("leaves an unsettled melt alone", () => {
    expect(meltTransactionPatch(result("pending"))).toBeNull();
    expect(meltTransactionPatch(result("unresolved"))).toBeNull();
  });
});
