import { NewOperation, ProofId } from "@linky-fit/linkshu";
import { Schema } from "effect";
import { linkyStore, runNow } from "../testing/linky";
import {
  transactionIdForOperation,
  transactionIdForQuote,
  transactionIdForRestore,
} from "./transactions";
import { makeWalletRepository } from "./wallet";

describe("transactions repository", () => {
  it("resolves a melt's operation and its quote to one row id", () => {
    const { store } = linkyStore();
    const melt = runNow(
      makeWalletRepository(store).operations.insert(
        Schema.decodeUnknownSync(NewOperation)({
          kind: "melt",
          status: "pending",
          mint: "https://mint.example",
          unit: "sat",
          keysetId: null,
          amount: 8,
          feeReserve: 1,
          inputsTotal: 9,
          quoteId: "quote-1",
          invoice: null,
          sourceMint: null,
          counter: null,
          locked: null,
          expiresAt: null,
          createdAt: 1_700_000_000,
          tokenText: null,
          error: null,
        }),
      ),
    );
    expect(melt.quoteId).not.toBeNull();
    if (melt.quoteId === null) return;
    expect(transactionIdForQuote("melt", melt.mint, melt.quoteId)).toBe(
      transactionIdForOperation(melt.id),
    );
  });

  it("gives a restore of the same proofs one row id in any order", () => {
    const a = ProofId.make("a");
    const b = ProofId.make("b");
    expect(transactionIdForRestore([a, b])).toBe(
      transactionIdForRestore([b, a]),
    );
  });
});
