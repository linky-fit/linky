import { StoredOperation } from "@linky-fit/linkshu";
import {
  createIdFromString,
  OwnerId,
  transactionIdForOperation,
} from "@linky-fit/linksync";
import type { TransactionRecord } from "@linky-fit/linksync";
import { Schema } from "effect";
import { assert, describe, expect, it } from "vitest";
import { TransactionId } from "./evoluIds";
import { buildLinkyPaymentRequestDeclineMessage } from "./paymentRequestMessage";
import {
  buildTransactionHistory,
  deriveDeclinedRequestIds,
  receiptSwaps,
  receiptSwapFee,
  transactionTitleKey,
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
  label: null,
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

describe("receiptSwaps", () => {
  const receive = operation({ kind: "receive", status: "done" });
  const item = makeRow({
    direction: "in",
    mint: receive.mint,
    id: transactionIdForOperation(receive.id),
  });
  const swap = (overrides: Partial<typeof StoredOperation.Encoded> = {}) =>
    operation({
      kind: "autoswap",
      status: "done",
      id: "swap",
      sourceMint: receive.mint,
      mint: "https://target.example",
      sourceOperationId: receive.id,
      ...overrides,
    });

  it("links only the matching receive, even for equal amounts at the same time", () => {
    const moved = swap();
    expect(
      receiptSwaps(item, [
        swap({ sourceOperationId: "other-receive" }),
        swap({ sourceOperationId: undefined }),
        swap({ sourceMint: "https://other.example" }),
        swap({ status: "failed" }),
        moved,
      ]),
    ).toEqual([moved]);
    expect(receiptSwaps({ ...item, direction: "out" }, [moved])).toEqual([]);
  });

  it("counts both actual fees only for the matching paid invoice at the issuer", () => {
    const moved = swap({ invoice: "lnbc1move" });
    const melt = operation({
      status: "paid",
      invoice: moved.invoice,
      swapFee: 1,
      feePaid: 2,
      feeReserve: 7,
    });
    expect(receiptSwapFee(moved, [melt])).toBe(3);
    expect(
      receiptSwapFee(moved, [operation({ ...melt, swapFee: 0, feePaid: 0 })]),
    ).toBe(0);
    expect(
      receiptSwapFee(moved, [
        operation({ ...melt, status: "pending" }),
        operation({ ...melt, invoice: "lnbc1other" }),
        operation({ ...melt, mint: moved.mint }),
        operation({ ...melt, swapFee: undefined }),
        operation({ ...melt, feePaid: undefined }),
      ]),
    ).toBeNull();
  });

  it("distinguishes a pending claim from one that has settled", () => {
    const pending = swap({ status: "pending" });
    expect(receiptSwaps(item, [pending])).toEqual([pending]);
  });
});

describe("buildTransactionHistory", () => {
  it.each(["meltQuoteId", "quoteId"])(
    "keeps a withdrawal naming its %s apart from the retry that paid the invoice",
    (quoteKey) => {
      const { transactions } = buildTransactionHistory(
        [
          makeRow({
            status: "pending",
            mint: "https://mint.example",
            detailsJson: details({
              [quoteKey]: "quote-1",
              invoice: "lnbc1retried",
            }),
          }),
        ],
        [
          operation({
            quoteId: "quote-2",
            status: "paid",
            invoice: "lnbc1retried",
          }),
        ],
      );
      expect(transactions[0]?.status).toBe("pending");
    },
  );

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

  it("takes the whole fee of a melt settled later from its operation", () => {
    const row = makeRow({
      fee: 2,
      id: transactionIdForOperation(operation().id),
    });
    const feeOf = (overrides: Partial<typeof StoredOperation.Encoded>) =>
      buildTransactionHistory(
        [row],
        [operation({ status: "paid", ...overrides })],
      ).transactions[0]?.fee;

    expect(feeOf({ feePaid: 2, swapFee: 1 })).toBe(3);
    expect(feeOf({})).toBe(2);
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

  it.each(["in", "out"] as const)(
    "lists every payment %s that names one request id",
    (direction) => {
      const method = direction === "in" ? "cashu_receive" : "cashu_chat";
      const { transactions } = buildTransactionHistory(
        ["first", "second"].map((name) =>
          makeRow({
            id: createIdFromString<"Transaction">(name),
            direction,
            method,
            detailsJson: details({ requestId: "reusable" }),
          }),
        ),
        [],
      );
      expect(transactions.map(({ hiddenReason }) => hiddenReason)).toEqual([
        null,
        null,
      ]);
    },
  );

  it("fills the empty fields of the kept row from its duplicate", () => {
    const contactId = createIdFromString<"Contact">("payer");
    const duplicate = makeRow({
      id: createIdFromString<"Transaction">("duplicate"),
      status: "pending",
      category: "contacts",
      method: "cashu_chat",
      contactId,
      fee: 2,
      label: "Birthday",
      note: "Dinner",
      error: "timed out",
      pendingLabel: "pending",
      detailsJson: details({ gainedTokenIds: ["change"], requestId: "r" }),
    });
    const kept = makeRow({
      amount: 50,
      detailsJson: details({ gainedTokenIds: ["change"] }),
    });
    const { transactions } = buildTransactionHistory([duplicate, kept], []);
    expect(transactions).toHaveLength(2);
    expect(transactions.find(({ id }) => id === kept.id)).toMatchObject({
      hiddenReason: null,
      status: "ok",
      amount: 50,
      category: "contacts",
      method: "cashu_chat",
      contactId,
      fee: 2,
      hiddenLabelIds: [duplicate.id],
      label: "Birthday",
      note: "Dinner",
      details: { requestId: "r" },
      error: null,
      pendingLabel: null,
    });
    expect(transactions.find(({ id }) => id === duplicate.id)).toMatchObject({
      hiddenReason: "duplicate",
    });
  });

  it("folds an issued token into the payment that spent it, still found by its id", () => {
    const issued = makeRow({
      id: createIdFromString<"Transaction">("issue"),
      note: "Dinner",
      detailsJson: details({ issuedTokenId: "token", usedTokenIds: ["input"] }),
    });
    const spend = makeRow({
      createdAtSec: issued.createdAtSec + 60,
      method: "cashu_chat",
      detailsJson: details({ usedTokenIds: ["token"] }),
    });
    const { transactions } = buildTransactionHistory([issued, spend], []);
    expect(transactions).toMatchObject([
      {
        id: spend.id,
        hiddenReason: null,
        note: "Dinner",
        details: { usedTokenIds: ["input"] },
      },
      { id: issued.id, hiddenReason: "duplicate" },
    ]);
  });

  it("lists a row that both issued and sent its token, as linky-v26.12.1 wrote it", () => {
    const { transactions } = buildTransactionHistory(
      [
        makeRow({
          detailsJson: details({
            issuedTokenId: "token",
            usedTokenIds: ["token"],
          }),
        }),
      ],
      [],
    );
    expect(transactions).toMatchObject([{ hiddenReason: null }]);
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

describe("transactionTitleKey", () => {
  const titleOf = (overrides: Partial<TransactionRecord>) => {
    const [item] = buildTransactionHistory(
      [makeRow(overrides)],
      [],
    ).transactions;
    assert(item !== undefined);
    return transactionTitleKey(item);
  };
  const received = (stored: object | null) =>
    titleOf({
      direction: "in",
      method: "cashu_receive",
      detailsJson: stored && details(stored),
    });

  it("says how a token without a contact came, for rows of earlier releases too", () => {
    const gainedTokenIds = ["token-1"];
    expect(received({ gainedTokenIds })).toBe("transactionCashuReceived");
    expect(received({ gainedToken: "cashuA" })).toBe(
      "transactionCashuReceived",
    );
    expect(received({ gainedTokenIds, requestId: "topup-qr" })).toBe(
      "transactionReceivedForRequest",
    );
    expect(received({ gainedTokenIds, unknownContactId: "unknown:ab" })).toBe(
      "transactionReceivedFromUnknown",
    );
    // Claims from the user's address: linky-v26.12.2 and older, then newer.
    expect(received(null)).toBe("transactionCashuInserted");
    expect(received({ receivedProofIds: ["proof-1"] })).toBe(
      "transactionCashuInserted",
    );
  });

  it("names no contact for a request paid to someone else", () => {
    const paid = { category: "contacts", method: "cashu_chat" } as const;
    expect(titleOf({ ...paid, detailsJson: details({ requestId: "r" }) })).toBe(
      "transactionPaidRequest",
    );
    expect(titleOf(paid)).toBe("transactionSentToContact");
  });
});
