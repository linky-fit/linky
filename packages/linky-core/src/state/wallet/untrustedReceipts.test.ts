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
import { collectReceipts } from "./untrustedReceipts";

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
