import {
  OperationKind,
  OperationStatus,
  StoredOperation,
} from "@linky-fit/linkshu";
import {
  createId,
  OwnerId,
  transactionIdForOperation,
  type TransactionRecord,
} from "@linky-fit/linksync";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { createCashuTokenId } from "../../lib/cashuTokenIdentity";
import {
  buildTransactionHistory,
  transactionTitleKey,
} from "../../lib/transactionHistory";
import { buildCashuToken } from "../../testing/cashuToken";
import { makeLightningInvoice } from "../../testing/lightningInvoice";
import { missingTransactions } from "./missingTransactions";

const MINT = "https://mint.example";
const TOKEN = buildCashuToken({ memo: "Lunch" });
const INVOICE = makeLightningInvoice();
const AT = 1_750_000_000;

const operation = (
  overrides: Partial<typeof StoredOperation.Encoded> = {},
): StoredOperation => {
  const kind = overrides.kind ?? "send";
  const quote = kind === "melt" || kind === "topup" || kind === "autoswap";
  return Schema.decodeUnknownSync(StoredOperation)({
    id: `op-${kind}`,
    kind,
    status: "done",
    mint: MINT,
    unit: "sat",
    keysetId: null,
    amount: 21,
    feeReserve: null,
    inputsTotal: null,
    quoteId: quote ? `quote-${kind}` : null,
    invoice: quote ? INVOICE : null,
    sourceMint: null,
    counter: null,
    locked: null,
    expiresAt: null,
    createdAt: AT,
    tokenText: quote ? null : TOKEN,
    error: null,
    ...overrides,
  });
};

const receive = (overrides: Partial<typeof StoredOperation.Encoded> = {}) =>
  operation({ kind: "receive", receivedAt: AT + 60, ...overrides });

const record = (
  overrides: Partial<TransactionRecord> = {},
): TransactionRecord => ({
  id: createId<"Transaction">(),
  ownerId: OwnerId.orThrow("AAAAAAAAAAAAAAAAAAAAAA"),
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  createdAtSec: AT,
  direction: "out",
  status: "ok",
  category: "cashu",
  amount: 21,
  fee: null,
  method: "cashu_chat",
  note: null,
  detailsJson: null,
  iconKind: null,
  contactId: null,
  mint: null,
  unit: "sat",
  error: null,
  pendingLabel: null,
  label: null,
  ...overrides,
});

const missing = (
  operations: readonly StoredOperation[],
  records: readonly TransactionRecord[] = [],
) => missingTransactions(records, operations, () => null);

const COUNTED = new Set([
  "topup done",
  "melt paid",
  "send done",
  "send externalized",
  "envelope done",
]);

describe("missingTransactions", () => {
  it.each(
    OperationKind.literals.flatMap((kind) =>
      OperationStatus.literals.map((status) => [kind, status] as const),
    ),
  )("lists a %s that is %s only when it moved money", (kind, status) => {
    expect(missing([operation({ kind, status })])).toHaveLength(
      COUNTED.has(`${kind} ${status}`) ? 1 : 0,
    );
  });

  it("lists a receive that succeeded, once beside its deferral, and none that was discarded", () => {
    const deferral = operation({ kind: "deferredReceive" });
    expect(missing([receive(), deferral])).toHaveLength(1);
    expect(missing([operation({ kind: "receive" }), deferral])).toEqual([]);
  });

  it("shows what the payment's own row would have", () => {
    const contactId = createId<"Contact">();
    const items = buildTransactionHistory(
      missingTransactions(
        [],
        [
          receive({ feePaid: 1 }),
          operation({ kind: "topup", createdAt: AT + 3 }),
          operation({
            kind: "melt",
            status: "paid",
            feePaid: 2,
            swapFee: 1,
            createdAt: AT + 2,
            invoice: makeLightningInvoice("10u"),
          }),
          operation({
            tokenText: buildCashuToken({ memo: "Gift", secretPrefix: "gift" }),
          }),
        ],
        (tokenId) =>
          tokenId === createCashuTokenId(TOKEN)
            ? { contactId, note: null, requestId: null }
            : null,
      ),
      [],
    ).transactions;
    const shared = { mint: MINT, unit: "sat", status: "ok", error: null };
    expect(items).toMatchObject([
      {
        ...shared,
        id: transactionIdForOperation(receive().id),
        direction: "in",
        amount: 20,
        fee: null,
        note: "Lunch",
        contactId,
        createdAtSec: AT + 60,
      },
      {
        ...shared,
        category: "lightning",
        direction: "in",
        amount: 21,
        note: "Username purchase",
        details: { lightningInvoice: INVOICE },
        createdAtSec: AT + 3,
      },
      {
        ...shared,
        category: "lightning",
        direction: "out",
        amount: 21,
        fee: 3,
        note: "Username purchase",
      },
      {
        ...shared,
        category: "cashu",
        direction: "out",
        amount: 21,
        note: "Gift",
        contactId: null,
        createdAtSec: AT,
      },
    ]);
    expect(
      transactionTitleKey({
        category: "cashu",
        contactId: null,
        direction: "in",
        method: "cashu_receive",
        details: items[0]?.details ?? null,
      }),
    ).toBe("transactionCashuReceived");
  });

  it("takes the note a topup kept and the one the message gave a received token", () => {
    const topup = operation({ kind: "topup", note: "Salary" });
    const received = receive({ tokenText: buildCashuToken() });
    const source = { contactId: null, note: "Tickets", requestId: null };
    expect(
      missingTransactions([], [topup, received], () => source),
    ).toMatchObject([{ note: "Salary" }, { note: "Tickets" }]);
  });

  it("names no fee for a melt that recorded only a part of it", () => {
    const melt = operation({ kind: "melt", status: "paid", swapFee: 1 });
    expect(missing([melt])).toMatchObject([{ amount: 21, fee: null }]);
  });

  it("leaves out what the wallet paid to itself", () => {
    const melt = operation({ kind: "melt", status: "paid" });
    const topup = operation({ kind: "topup" });
    expect(missing([melt, topup])).toEqual([]);
    const failedSwap = operation({ kind: "autoswap", status: "failed" });
    expect(missing([melt, failedSwap])).toEqual([]);
    expect(missing([topup, failedSwap])).toEqual([]);
  });

  const melt = operation({ kind: "melt", status: "paid" });
  const topup = operation({ kind: "topup" });
  const send = operation();
  it.each([
    ["id", melt, { id: transactionIdForOperation(melt.id) }],
    ["quote", melt, { mint: MINT, details: { meltQuoteId: melt.quoteId } }],
    [
      "quote before its mint synced",
      melt,
      { details: { meltQuoteId: melt.quoteId } },
    ],
    [
      "Fazole withdrawal quote",
      melt,
      { mint: MINT, details: { app: "fazole", quoteId: melt.quoteId } },
    ],
    ["paid invoice", melt, { details: { lightningInvoice: INVOICE } }],
    ["topup invoice", topup, { details: { lightningInvoice: INVOICE } }],
    [
      "issued token",
      send,
      { details: { issuedTokenId: createCashuTokenId(TOKEN) } },
    ],
    [
      "spent token",
      send,
      { details: { usedTokenIds: ["x", createCashuTokenId(TOKEN)] } },
    ],
    ["older gained token", receive(), { details: { acceptedToken: TOKEN } }],
    ["older issued token", send, { details: { issuedToken: TOKEN } }],
    ["older spent token", send, { details: { usedInputTokens: [TOKEN] } }],
    [
      "gained token",
      receive(),
      { details: { gainedTokenIds: [createCashuTokenId(TOKEN)] } },
    ],
    [
      "Fazole payment",
      topup,
      { details: { app: "fazole", bitcoin: { invoice: INVOICE } } },
    ],
    [
      "Fazole receive",
      receive(),
      {
        details: { app: "fazole", cashuReceive: { operationId: "op-receive" } },
      },
    ],
    [
      "Fazole withdrawal",
      send,
      { details: { app: "fazole", operationId: "op-send" } },
    ],
  ])("leaves out a payment a row knows by its %s", (_, op, row) => {
    const { details, id, mint } = {
      id: createId<"Transaction">(),
      mint: null,
      details: null,
      ...row,
    };
    const recorded = record({
      id,
      mint,
      detailsJson: details === null ? null : JSON.stringify(details),
    });
    expect(missing([op], [recorded])).toEqual([]);
    expect(missing([op], [record()])).toHaveLength(1);
  });

  it.each([
    ["withdrawal", send, "cashu", { operationId: send.id }],
    ["payment", topup, "lightning", { bitcoin: { invoice: INVOICE } }],
  ])(
    "keeps the label of a payment on the %s row Fazole writes for it later",
    (_, op, method, details) => {
      const labelled = operation({ kind: op.kind, label: "Rent" });
      const row = record({
        direction: op.kind === "topup" ? "in" : "out",
        method,
        detailsJson: JSON.stringify({ app: "fazole", ...details }),
      });
      for (const records of [missing([labelled]), [row]])
        expect(
          buildTransactionHistory(records, [labelled]).transactions,
        ).toMatchObject([{ label: "Rent", labelOperationId: op.id }]);
    },
  );

  it("keeps a topup apart from the Fazole payment a bank transfer settled", () => {
    const settled = record({
      direction: "in",
      method: "bank",
      detailsJson: JSON.stringify({ bitcoin: { invoice: INVOICE } }),
    });
    const receipt = record({
      direction: "in",
      method: "lightning",
      detailsJson: JSON.stringify({ operationId: topup.id }),
    });
    const { transactions } = buildTransactionHistory(
      [settled, receipt],
      [topup],
    );
    expect(transactions.map(({ hiddenReason }) => hiddenReason)).toEqual([
      null,
      null,
    ]);
  });

  it("leaves out every payment one row names, not only the first", () => {
    const second = buildCashuToken({ secretPrefix: "second" });
    const usedTokenIds = [TOKEN, second].map(createCashuTokenId);
    expect(
      missing(
        [send, operation({ id: "op-second", tokenText: second })],
        [record({ detailsJson: JSON.stringify({ usedTokenIds }) })],
      ),
    ).toEqual([]);
  });

  it.each([
    [{ lightningInvoice: INVOICE, meltQuoteId: "quote-failed" }],
    [{ app: "fazole", quoteId: "quote-failed", invoice: INVOICE }],
  ])(
    "lists a payment whose invoice failed under another quote (%j)",
    (details) => {
      const failed = record({ detailsJson: JSON.stringify(details) });
      expect(missing([melt], [failed])).toHaveLength(1);
    },
  );

  it.each([
    ["another mint's payment", { mint: "https://other.example" }],
    ["a topup", { mint: MINT, direction: "in" as const }],
  ])("lists a payment whose quote id %s also has", (_, columns) => {
    const other = record({
      ...columns,
      detailsJson: JSON.stringify({ quoteId: melt.quoteId }),
    });
    expect(missing([melt], [other])).toHaveLength(1);
  });

  it("lists a claimed envelope once, whatever else spent its token", () => {
    const envelope = operation({ kind: "envelope" });
    expect(missing([envelope])).toHaveLength(1);
    expect(missing([envelope, send])).toHaveLength(1);
    const paid = operation({ kind: "melt", status: "paid", tokenText: TOKEN });
    expect(missing([envelope, paid])).toMatchObject([
      { id: transactionIdForOperation(paid.id) },
    ]);
  });

  it("leaves out the send of a recurring run's recorded envelope", () => {
    const envelope = operation({ kind: "envelope" });
    const run = record({ id: transactionIdForOperation(envelope.id) });
    expect(missing([send, envelope], [run])).toEqual([]);
  });
});
