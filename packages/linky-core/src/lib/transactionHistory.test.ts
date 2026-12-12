import { StoredOperation } from "@linky-fit/linkshu";
import {
  OwnerId,
  transactionIdForOperation,
  type TransactionRecord,
} from "@linky-fit/linksync";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { TransactionId } from "./evoluIds";
import { buildLinkyPaymentRequestDeclineMessage } from "./paymentRequestMessage";
import {
  buildTransactionHistory,
  deriveDeclinedRequestIds,
} from "./transactionHistory";

const makeRow = (ov: Partial<TransactionRecord> = {}): TransactionRecord => ({
  id: TransactionId.orThrow("AAAAAAAAAAAAAAAAAAAAAA"),
  ownerId: OwnerId.orThrow("AAAAAAAAAAAAAAAAAAAAAA"),
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  createdAtSec: 1_700_000_000,
  direction: "out",
  status: "ok",
  category: "cashu",
  amount: null,
  fee: null,
  method: null,
  note: null,
  detailsJson: null,
  iconKind: null,
  contactId: null,
  mint: null,
  unit: null,
  error: null,
  pendingLabel: null,
  ...ov,
});

const op = (
  ov: Partial<typeof StoredOperation.Encoded> = {},
): StoredOperation =>
  Schema.decodeUnknownSync(StoredOperation)({
    id: "op-1",
    kind: "melt",
    status: "pending",
    mint: "https://mint.example",
    unit: "sat",
    keysetId: null,
    amount: 42,
    feeReserve: null,
    inputsTotal: null,
    quoteId: "quote-1",
    invoice: null,
    sourceMint: null,
    counter: null,
    locked: null,
    expiresAt: null,
    createdAt: 1_700_000_000,
    tokenText: null,
    error: null,
    ...ov,
  });

describe("transactionHistory", () => {
  it("settles legacy pending melt, preserves confirmed receipts, and keeps pending sends pending", () => {
    const melt = buildTransactionHistory(
      [
        makeRow({
          status: "pending",
          mint: "https://mint.example",
          detailsJson: JSON.stringify({ meltQuoteId: "quote-1" }),
        }),
      ],
      [op({ status: "unpaid" })],
    );
    expect(melt.transactions[0]).toMatchObject({
      status: "error",
      hiddenReason: null,
    });

    const receive = op({
      kind: "receive",
      status: "failed",
      quoteId: null,
      tokenText: "cashuBtoken",
    });
    expect(
      buildTransactionHistory(
        [
          makeRow({
            id: transactionIdForOperation(receive.id),
            direction: "in",
          }),
        ],
        [receive],
      ).transactions[0],
    ).toMatchObject({ status: "ok", hiddenReason: null });

    const send = op({
      kind: "send",
      status: "done",
      quoteId: null,
      tokenText: "cashuBsent",
    });
    expect(
      buildTransactionHistory(
        [
          makeRow({
            id: transactionIdForOperation(send.id),
            status: "pending",
          }),
        ],
        [send],
      ).transactions[0],
    ).toMatchObject({ status: "pending" });
  });

  it("names a declined NUT-26 creqb request by its id", () => {
    const request =
      "CREQB1QYQQSDNXV4JK2CMPVCPQQZQQQQQQQQQQQQ2SXQQPQQZQQQGQQUQGSQGQQYQQYQPQRUS58MCHZDDXUJUK58520V7JSJENVW3GNJD6N3TXASWG9GGLFJMSXQQMQ9EPSAMNWVAZ7TMJV4KXZ7FWWDHX7UN59EEK7CMFV9KQXQQNQ9EPQAMNWVAZ7TMWDAEHGU3WWA5KUEGRQQGQZUSDWAEHXW309AHX7UEWD3HKCQCQZUQHY9RHWDEN5TE0WFJKCCTE9EJXZMT4WVHXJMCDM3ZKJ";
    expect(
      deriveDeclinedRequestIds([
        { content: request, rumorId: "rumor-1", createdAtSec: 1 },
        {
          content: buildLinkyPaymentRequestDeclineMessage("rumor-1"),
          rumorId: "rumor-2",
          createdAtSec: 2,
        },
      ]),
    ).toEqual(new Set(["6feeecaf"]));
  });
});
