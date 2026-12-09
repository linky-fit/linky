import { OperationId, StoredOperation } from "@linky-fit/linkshu";
import { OwnerId, transactionIdForOperation } from "@linky-fit/linksync";
import type { TransactionRecord } from "@linky-fit/linksync";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { TransactionId } from "./evoluIds";
import { buildLinkyPaymentRequestDeclineMessage } from "./paymentRequestMessage";
import {
  buildTransactionHistory,
  deriveDeclinedRequestIds,
} from "./transactionHistory";

const ownerId = OwnerId.orThrow("AAAAAAAAAAAAAAAAAAAAAA");
const makeRow = (
  overrides: Partial<TransactionRecord> = {},
): TransactionRecord => ({
  id: TransactionId.orThrow("AAAAAAAAAAAAAAAAAAAAAA"),
  ownerId,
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
  ...overrides,
});

const operation = (
  overrides: Partial<typeof StoredOperation.Encoded> = {},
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
    ...overrides,
  });

const details = (value: object) => JSON.stringify(value);

describe("buildTransactionHistory", () => {
  it("preserves absent amounts and fees instead of displaying zero", () => {
    const { transactions } = buildTransactionHistory([makeRow()], []);
    expect(transactions).toHaveLength(1);
    expect(transactions[0]).toMatchObject({ amount: null, fee: null });
  });

  it("merges emitted token details into its eventual spend", () => {
    const issued = makeRow({
      detailsJson: JSON.stringify({
        issuedTokenId: "token-id",
        invoice: "stored invoice",
      }),
    });
    const spent = makeRow({
      id: TransactionId.orThrow("AQEBAQEBAQEBAQEBAQEBAQ"),
      createdAtSec: 1_700_000_001,
      amount: 42,
      detailsJson: JSON.stringify({ usedTokenIds: ["token-id"] }),
    });
    const { transactions } = buildTransactionHistory([issued, spent], []);
    expect(transactions).toHaveLength(1);
    expect(transactions[0]).toMatchObject({
      id: spent.id,
      amount: 42,
      details: { invoice: "stored invoice", usedTokenIds: ["token-id"] },
    });
  });

  it("settles a pending row by its operation", () => {
    const melt = operation({ status: "paid" });
    const { transactions } = buildTransactionHistory(
      [makeRow({ id: transactionIdForOperation(melt.id), status: "pending" })],
      [melt],
    );
    expect(transactions[0]).toMatchObject({ status: "ok", hiddenReason: null });
  });

  it("settles a legacy pending melt row by mint and quote", () => {
    const { transactions } = buildTransactionHistory(
      [
        makeRow({
          status: "pending",
          mint: "https://mint.example",
          detailsJson: details({ meltQuoteId: "quote-1" }),
        }),
      ],
      [operation({ status: "unpaid" })],
    );
    expect(transactions[0]).toMatchObject({
      status: "error",
      hiddenReason: null,
    });
  });

  it("never downgrades a row a receipt confirmed", () => {
    const receive = operation({
      kind: "receive",
      status: "failed",
      quoteId: null,
      tokenText: "cashuBtoken",
    });
    const { transactions } = buildTransactionHistory(
      [makeRow({ id: transactionIdForOperation(receive.id), direction: "in" })],
      [receive],
    );
    expect(transactions[0]).toMatchObject({ status: "ok", hiddenReason: null });
  });

  it("keeps failures and a returned send visible", () => {
    const send = operation({
      id: OperationId.make("op-send"),
      kind: "send",
      status: "returned",
      quoteId: null,
      tokenText: "cashuBsent",
    });
    const { transactions } = buildTransactionHistory(
      [
        makeRow({ status: "error" }),
        makeRow({
          id: transactionIdForOperation(send.id),
          createdAtSec: 1_700_000_001,
        }),
      ],
      [send],
    );
    expect(
      transactions.map((item) => [item.hiddenReason, item.isReturned]),
    ).toEqual([
      [null, true],
      [null, false],
    ]);
  });

  it("leaves a pending token send pending although its operation is done", () => {
    const send = operation({
      kind: "send",
      status: "done",
      quoteId: null,
      tokenText: "cashuBsent",
    });
    const { transactions } = buildTransactionHistory(
      [makeRow({ id: transactionIdForOperation(send.id), status: "pending" })],
      [send],
    );
    expect(transactions[0]).toMatchObject({ status: "pending" });
  });

  it("links a legacy invoice row only to the operation of its direction", () => {
    const invoice = "lnbc1shared";
    const lightningDetails = details({ lightningInvoice: invoice });
    const { transactions } = buildTransactionHistory(
      [
        makeRow({ direction: "out", detailsJson: lightningDetails }),
        makeRow({
          id: TransactionId.orThrow("AQEBAQEBAQEBAQEBAQEBAQ"),
          direction: "in",
          detailsJson: lightningDetails,
        }),
      ],
      [
        operation({ status: "paid", invoice }),
        operation({
          id: OperationId.make("op-topup"),
          kind: "topup",
          status: "done",
          quoteId: "quote-2",
          invoice,
        }),
      ],
    );
    expect(transactions.map((item) => item.hiddenReason)).toEqual([null, null]);
  });

  it("keeps the best of rows that record one event and hides the rest", () => {
    const quote = details({ meltQuoteId: "quote-1" });
    const mint = "https://mint.example";
    const first = makeRow({
      id: TransactionId.orThrow("AQEBAQEBAQEBAQEBAQEBAQ"),
      mint,
      detailsJson: quote,
    });
    const later = makeRow({
      id: TransactionId.orThrow("AgICAgICAgICAgICAgICAg"),
      mint,
      detailsJson: quote,
      createdAtSec: 1_700_000_005,
    });
    const { transactions } = buildTransactionHistory(
      [later, first],
      [operation({ status: "paid" })],
    );
    expect(transactions.map((item) => [item.id, item.hiddenReason])).toEqual([
      [later.id, "duplicate"],
      [first.id, null],
    ]);
  });
});

describe("deriveDeclinedRequestIds", () => {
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
