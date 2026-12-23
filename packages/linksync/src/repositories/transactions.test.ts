import { NewOperation, ProofId } from "@linky-fit/linkshu";
import { createId } from "@linky-fit/domain";
import { Schema } from "effect";
import { linkyStore, runNow } from "../testing/linky";
import { makeOnchainTransfersRepository } from "./onchainTransfers";
import {
  makeTransactionsRepository,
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

  it("keeps the label through a rotation and a payment write, until it is removed", () => {
    const { store } = linkyStore();
    const transactions = makeTransactionsRepository(store);
    const id = createId<"Transaction">();
    runNow(
      transactions.insert({
        id,
        createdAtSec: 100,
        direction: "out",
        status: "pending",
        note: "Dinner",
      }),
    );
    expect(runNow(transactions.byId(id))?.label).toBeNull();
    runNow(transactions.update(id, { label: "Birthday" }));
    runNow(store.rotate("transactions"));
    runNow(transactions.update(id, { status: "ok" }));
    expect(runNow(transactions.all)).toMatchObject([
      { id, status: "ok", note: "Dinner", label: "Birthday" },
    ]);
    runNow(transactions.update(id, { label: null }));
    expect(runNow(transactions.all)).toMatchObject([
      { id, note: "Dinner", label: null },
    ]);
  });

  it("does not copy a missing label into a new shard, where another device may have set one", () => {
    const { db, store } = linkyStore();
    const transactions = makeTransactionsRepository(store);
    const id = createId<"Transaction">();
    runNow(
      transactions.insert({
        id,
        createdAtSec: 100,
        direction: "out",
        status: "pending",
      }),
    );
    runNow(store.rotate("transactions"));
    const mutate = vi.spyOn(db, "mutate");
    runNow(transactions.update(id, { status: "ok" }));
    expect(mutate.mock.calls[0]?.[0][0]?.row).not.toHaveProperty("label");
  });

  it("stores a label on an on-chain transfer", () => {
    const { store } = linkyStore();
    const transfers = makeOnchainTransfersRepository(store);
    const id = createId<"OnchainTransfer">();
    runNow(
      transfers.insert({
        id,
        createdAtSec: 100,
        role: "user",
        peerPubkey: "ab".repeat(32),
        direction: "send",
        amount: 1_000,
        feeBasisPoints: 100,
      }),
    );
    runNow(transfers.update(id, { label: "Savings" }));
    expect(runNow(transfers.all)).toMatchObject([{ id, label: "Savings" }]);
  });
});
