import { transactionIdForOperation } from "@linky-fit/linksync";
import {
  StoredOperation,
  TokenTransfer,
  type StoredProof,
} from "@linky-fit/linkshu";
import {
  encodePaymentRequestPayload,
  PaymentRequestId,
} from "@linky-fit/linkshu/payment-request";
import { Schema } from "effect";

import { expect, it } from "vitest";
import {
  createStoredProofFixture,
  createTransferFixture,
} from "../../testing/cashuInventory";
import { buildCashuToken } from "../../testing/cashuToken";
import { createCashuTokenId } from "../../lib/cashuTokenIdentity";
import { extractCashuTokenFromText } from "../../lib/tokenText";
import type { LocalNostrMessage } from "../../types/appTypes";
import { emptyReadModel } from "../linkshu/readModel";
import { collectReceipts, tokenSourcesOf } from "./untrustedReceipts";

const incoming = (contactId: string, content: string): LocalNostrMessage => ({
  contactId,
  content,
  createdAtSec: 1,
  direction: "in",
  id: contactId,
  pubkey: "pubkey",
  rumorId: null,
  wrapId: "wrap",
});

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

const requestPayment = (requestId: string, memo?: string) =>
  encodePaymentRequestPayload({
    id: PaymentRequestId.make(requestId),
    ...(memo ? { memo } : {}),
    mint: "https://mint.example",
    unit: "sat",
    proofs: [
      {
        id: "009a1f293253e41e",
        amount: 8,
        secret: "secret",
        C: "02" + "ab".repeat(32),
      },
    ],
  });

const sourceOf = (...payloads: readonly [string, ...string[]]) =>
  tokenSourcesOf(payloads.map((payload) => incoming("alice", payload))).get(
    createCashuTokenId(extractCashuTokenFromText(payloads[0]) ?? ""),
  );

it("reads a payment request payment's sender, request id and memo off its message", () => {
  expect(sourceOf(requestPayment("request-1", "Tickets"))).toEqual({
    contactId: "alice",
    note: "Tickets",
    requestId: "request-1",
  });
});

it("names no request or note for a token sent for two requests", () => {
  expect(
    sourceOf(
      requestPayment("request-1"),
      requestPayment("request-2", "Tickets"),
    ),
  ).toEqual({ contactId: "alice", note: null, requestId: null });
});

it.each([
  ["another request", requestPayment("request-2", "Dinner")],
  ["plain text", "never mind"],
])("keeps what a message paid after an edit to %s", (_, content) => {
  const original = requestPayment("request-1", "Tickets");
  const token = extractCashuTokenFromText(original) ?? "";
  expect(
    tokenSourcesOf([
      { ...incoming("alice", content), originalContent: original },
    ]).get(createCashuTokenId(token)),
  ).toEqual({ contactId: "alice", note: "Tickets", requestId: "request-1" });
});

it("names no sender for a token several contacts sent", () => {
  const tokenText = buildCashuToken();
  const sources = tokenSourcesOf(
    ["alice", "bob", "alice"].map((id) => incoming(id, tokenText)),
  );
  expect(sources.get(createCashuTokenId(tokenText))?.contactId).toBeNull();
});
