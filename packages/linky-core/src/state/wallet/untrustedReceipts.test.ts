import { transactionIdForOperation } from "@linky-fit/linksync";
import {
  StoredOperation,
  TokenTransfer,
  type StoredProof,
} from "@linky-fit/linkshu";
import { Schema } from "effect";

import { expect, it } from "vitest";
import {
  createStoredProofFixture,
  createTransferFixture,
} from "../../testing/cashuInventory";
import { emptyReadModel } from "../linkshu/readModel";
import type { ReviewToken } from "./mintTrust";
import {
  collectReceipts,
  currentPayments,
  groupByMint,
} from "./untrustedReceipts";

const original = createStoredProofFixture();
const transfer = Schema.decodeUnknownSync(TokenTransfer)(
  createTransferFixture({ kind: "receive", status: "done" }),
);
const replacement = {
  ...createStoredProofFixture({ id: "replacement", amount: 1 }),
  sourceOperationId: transfer.id,
};
const review = (
  unspentProofs: StoredProof[],
  operations: StoredOperation[] = [],
) => {
  return collectReceipts(
    { ...emptyReadModel, unspentProofs, operations, transfers: [transfer] },
    [],
    true,
    () => [
      {
        id: transactionIdForOperation(transfer.id),
        contactId: null,
        detailsJson: JSON.stringify({ receivedProofIds: [original.id] }),
      },
    ],
    () => new Map(),
  );
};

it("keeps a failed swap with its receipt and dismisses only that payment", () => {
  expect(review([original])).toMatchObject({
    count: 1,
    receipts: [{ id: transfer.id, amount: 100 }],
  });
  const failed = { ...replacement, reviewSwapFailed: true };
  expect(review([failed])).toMatchObject({
    count: 1,
    receipts: [{ id: transfer.id, swapFailed: true }],
  });
  const other = createStoredProofFixture({ id: "other", amount: 8 });
  expect(review([{ ...failed, reviewDismissed: true }, other])).toMatchObject({
    count: 1,
    receipts: [],
    dismissed: [{ id: transfer.id }],
    otherFunds: [{ amount: 8 }],
  });
});

it("keeps change from completed swaps in mint settings without another review or badge", () => {
  const swap = Schema.decodeUnknownSync(StoredOperation)({
    ...createTransferFixture(),
    id: "swap",
    kind: "autoswap",
    status: "done",
    sourceOperationId: transfer.id,
  });
  const melt = Schema.decodeUnknownSync(StoredOperation)({
    ...createTransferFixture(),
    id: "melt",
    kind: "melt",
    status: "paid",
  });
  const refund = {
    ...createStoredProofFixture({ id: "refund", amount: 2 }),
    sourceOperationId: melt.id,
  };
  const result = review([original, replacement, refund], [swap, melt]);
  expect(result).toMatchObject({
    count: 0,
    receipts: [],
    otherFunds: [],
    dismissed: [],
  });
  expect(result.change.get(original.mint)).toBe(103);
  const paying = Schema.decodeUnknownSync(StoredOperation)({
    ...melt,
    sourceOperationId: transfer.id,
  });
  expect(review([original, replacement], [paying]).count).toBe(0);
});

const payment = (id: string, mint: string, amount: number): ReviewToken => ({
  id: null,
  mint,
  amount,
  unit: "sat",
  proofIds: [createStoredProofFixture({ id }).id],
  contactId: null,
});
const large = payment("large", "https://new.example", 62);
const small = payment("small", "https://new.example", 1);
const elsewhere = payment("elsewhere", "https://other.example", 5);

it("reviews all payments of a mint together and keeps mints apart", () => {
  expect(groupByMint([large, elsewhere, small])).toEqual([
    { mint: "https://new.example", payments: [large, small] },
    { mint: "https://other.example", payments: [elsewhere] },
  ]);
});

it("ends the review of a trusted mint's payments, with the count reaching zero with the last review", () => {
  const receives = [large, small, elsewhere].map((item) => ({
    item,
    transfer: Schema.decodeUnknownSync(TokenTransfer)(
      createTransferFixture({
        id: `receive-${item.amount}`,
        kind: "receive",
        status: "done",
        mint: item.mint,
        amount: item.amount,
      }),
    ),
  }));
  const waiting = (trusted: string[]) => {
    const { receipts, otherFunds, count } = collectReceipts(
      {
        ...emptyReadModel,
        unspentProofs: receives.map(({ item }) =>
          createStoredProofFixture({
            id: `proof-${item.amount}`,
            mint: item.mint,
            amount: item.amount,
          }),
        ),
        transfers: receives.map(({ transfer }) => transfer),
      },
      trusted,
      true,
      () =>
        receives.map(({ item, transfer }) => ({
          id: transactionIdForOperation(transfer.id),
          contactId: null,
          detailsJson: JSON.stringify({
            receivedProofIds: [`proof-${item.amount}`],
          }),
        })),
      () => new Map(),
    );
    const reviews = groupByMint([...receipts, ...otherFunds]);
    return { count, mints: reviews.map(({ mint }) => mint) };
  };
  expect(waiting([])).toEqual({
    count: 3,
    mints: [large.mint, elsewhere.mint],
  });
  expect(waiting([large.mint])).toEqual({ count: 1, mints: [elsewhere.mint] });
  expect(waiting([large.mint, elsewhere.mint])).toEqual({
    count: 0,
    mints: [],
  });
});

it("follows a mint's waiting payments until none is left", () => {
  const review = { mint: large.mint, payments: [large, small] };
  const later = payment("later", large.mint, 8);
  const current = (waiting: ReviewToken[], dismissed: ReviewToken[] = []) =>
    currentPayments(review, { waiting, dismissed });
  expect(current([large, small, later, elsewhere])).toEqual([
    large,
    small,
    later,
  ]);
  expect(current([small, elsewhere], [large])).toEqual([small]);
  // One payment was swapped and the other dismissed on another device.
  expect(current([elsewhere], [small])).toEqual([]);
});

it("keeps a single payment's review to that payment", () => {
  expect(
    currentPayments(small, { waiting: [large, small], dismissed: [] }),
  ).toEqual([small]);
  expect(
    currentPayments(small, { waiting: [large], dismissed: [small] }),
  ).toEqual([]);
});
