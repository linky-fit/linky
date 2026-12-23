import {
  encodePaymentRequestPayload,
  PaymentRequestId,
} from "@linky-fit/linkshu/payment-request";
import { OperationId } from "@linky-fit/linkshu";
import {
  createId,
  createIdFromString,
  OwnerId,
  transactionIdForOperation,
  type TransactionRecord,
} from "@linky-fit/linksync";
import { encode } from "cbor-x";
import { nip19 } from "nostr-tools";
import { describe, expect, it } from "vitest";
import type { LocalNostrMessage } from "../types/appTypes";
import { encodeBase64Url } from "../utils/base64";
import { buildCashuPaymentRequestMessage } from "./paymentRequestMessage";
import {
  earlierPaymentOf,
  foldPaidRequests,
  hasPendingPaymentFor,
  paymentRequestAnswersByRumorId,
  receivedSatByRequestId,
  requestIdFulfilledBy,
  transactionRequestStatus,
  type ReceivedSatByRequestId,
} from "./paymentRequestStatus";
import {
  buildTransactionHistory,
  type HistoryRecord,
  type TransactionItem,
} from "./transactionHistory";

const REQUEST_ID = PaymentRequestId.make("request-1");
// getPublicKey of the all-ones secret key; the parser checks it is on-curve.
const NPROFILE = nip19.nprofileEncode({
  pubkey: "1b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f",
  relays: [],
});

const request = (
  requestId: PaymentRequestId | null,
  amount: number | null = 21,
): string =>
  requestId === null || amount === null
    ? `creqA${encodeBase64Url(
        encode({
          ...(amount === null ? {} : { a: amount }),
          ...(requestId === null ? {} : { i: requestId }),
          u: "sat",
          m: [],
        }),
      )}`
    : buildCashuPaymentRequestMessage({
        amount,
        mintUrls: [],
        recipientNprofile: NPROFILE,
        requestId,
      });

const payload = (requestId: PaymentRequestId | null): string =>
  encodePaymentRequestPayload({
    id: requestId,
    mint: "https://mint.example",
    unit: "sat",
    proofs: [{ id: "009a1f293253e41e", amount: 21, secret: "s", C: "02ab" }],
  });

const bareToken = `cashuA${encodeBase64Url(
  new TextEncoder().encode(
    JSON.stringify({
      token: [
        {
          mint: "https://mint.example",
          proofs: [
            { id: "009a1f293253e41e", amount: 21, secret: "s", C: "02ab" },
          ],
        },
      ],
      unit: "sat",
    }),
  ),
)}`;

type Row = Pick<
  LocalNostrMessage,
  "content" | "createdAtSec" | "direction" | "replyToId" | "rumorId" | "status"
>;

const row = (
  rumorId: string,
  direction: Row["direction"],
  content: string,
  createdAtSec: number,
  replyToId: string | null = null,
): Row => ({ content, createdAtSec, direction, replyToId, rumorId });

const receivedInFull: ReceivedSatByRequestId = new Map([
  [REQUEST_ID, new Map([["https://mint.example", 21]])],
]);

const statusOf = (rows: Row[], received = receivedInFull) =>
  paymentRequestAnswersByRumorId(rows, received).get("req") ?? "requested";

describe("paymentRequestAnswersByRumorId", () => {
  it("allows retry when the payment never entered the outbox", () => {
    const failed = {
      ...row("pay", "out", payload(REQUEST_ID), 2),
      status: "pending" as const,
      localOnly: true,
    };
    expect(hasPendingPaymentFor(REQUEST_ID, [failed])).toBe(false);
    expect(statusOf([row("req", "in", request(REQUEST_ID), 1), failed])).toBe(
      "requested",
    );
  });
  it("disables a second payment while awaiting relay acceptance", () => {
    expect(
      statusOf([
        row("req", "in", request(REQUEST_ID), 1),
        { ...row("pay", "out", payload(REQUEST_ID), 2), status: "pending" },
      ]),
    ).toBe("pending");
  });
  it.each([
    ["a request I received, paid by me", "in", "out", "paid"],
    ["a request I received, paid by the requester", "in", "in", "requested"],
  ] as const)(
    "marks %s as %s",
    (_, requestDirection, paymentDirection, status) => {
      expect(
        statusOf([
          row("req", requestDirection, request(REQUEST_ID), 1),
          row("pay", paymentDirection, payload(REQUEST_ID), 2),
        ]),
      ).toBe(status);
    },
  );

  it("counts my request without an amount paid by any amount that reached the wallet", () => {
    const rows = [
      row("req", "out", request(REQUEST_ID, null), 1),
      row("pay", "in", payload(REQUEST_ID), 2),
    ];
    expect(statusOf(rows, new Map())).toBe("requested");
    expect(
      statusOf(
        rows,
        new Map([[REQUEST_ID, new Map([["https://mint.example", 1]])]]),
      ),
    ).toBe("paid");
  });

  it("ignores an incoming payload naming another request id, even as a reply", () => {
    expect(
      statusOf(
        [
          row("req", "out", request(REQUEST_ID), 1),
          row("pay", "in", payload(PaymentRequestId.make("other")), 2, "req"),
        ],
        new Map([
          [
            PaymentRequestId.make("other"),
            new Map([["https://mint.example", 21]]),
          ],
        ]),
      ),
    ).toBe("requested");
  });

  it("ignores an incoming bare token replying to the request", () => {
    expect(
      statusOf(
        [
          row("req", "out", request(REQUEST_ID), 1),
          row("pay", "in", bareToken, 2, "req"),
        ],
        new Map(),
      ),
    ).toBe("requested");
  });

  it("counts my own bare token replying to a request I received, as an older Linky paid it", () => {
    expect(
      statusOf([
        row("req", "in", request(REQUEST_ID), 1),
        row("pay", "out", bareToken, 2, "req"),
      ]),
    ).toBe("paid");
  });
});

describe("requestIdFulfilledBy", () => {
  const incoming = { content: payload(REQUEST_ID), direction: "in" as const };

  it("links an incoming payload to the request I sent with its id", () => {
    expect(
      requestIdFulfilledBy(incoming, [
        { content: request(REQUEST_ID), direction: "out" },
      ]),
    ).toBe(REQUEST_ID);
  });

  it.each([
    ["the request with its id came from the peer", incoming, "in"],
    [
      "the payment is my own",
      { ...incoming, direction: "out" as const },
      "out",
    ],
  ] as const)("links nothing when %s", (_, payment, requestDirection) => {
    expect(
      requestIdFulfilledBy(payment, [
        { content: request(REQUEST_ID), direction: requestDirection },
      ]),
    ).toBeNull();
  });
});

describe("receivedSatByRequestId", () => {
  const receive = (
    requestId: string | null,
    amount: number | null,
    overrides: Partial<HistoryRecord> = {},
    gainedTokenIds?: string[],
  ): HistoryRecord => ({
    id: createId<"Transaction">(),
    amount,
    category: "cashu",
    contactId: null,
    createdAtSec: 1,
    detailsJson: JSON.stringify({
      ...(requestId === null ? {} : { requestId }),
      ...(gainedTokenIds ? { gainedTokenIds } : {}),
    }),
    direction: "in",
    error: null,
    fee: null,
    label: null,
    mint: "https://mint.example",
    method: "cashu_receive",
    note: null,
    pendingLabel: null,
    status: "ok",
    unit: "sat",
    ...overrides,
  });

  it("counts a receive two rows record once", () => {
    expect(
      receivedSatByRequestId([
        receive(REQUEST_ID, 21, {}, ["token-1"]),
        receive(REQUEST_ID, 21, {}, ["token-1"]),
        receive(REQUEST_ID, 21, {}, ["token-2"]),
      ]),
    ).toEqual(new Map([[REQUEST_ID, new Map([["https://mint.example", 42]])]]));
  });

  it("counts only receipts from the original strict list, including partial payments", () => {
    const restricted = buildCashuPaymentRequestMessage({
      requestId: REQUEST_ID,
      amount: 21,
      recipientNprofile: NPROFILE,
      mintUrls: ["https://mint.example/"],
    });
    const rows = [row("req", "out", restricted, 1)];
    const records = [
      receive(REQUEST_ID, 20),
      receive(REQUEST_ID, 10, { mint: "https://other.example" }),
    ];
    expect(statusOf(rows, receivedSatByRequestId(records))).toBe("requested");
    expect(
      statusOf(
        rows,
        receivedSatByRequestId([...records, receive(REQUEST_ID, 1)]),
      ),
    ).toBe("paid");
  });

  it("sums the sats received for each request id", () => {
    expect(
      receivedSatByRequestId([
        receive("request-1", 10),
        receive("request-1", 11),
        receive("request-2", 5),
        receive(null, 50),
      ]),
    ).toEqual(
      new Map([
        [REQUEST_ID, new Map([["https://mint.example", 21]])],
        [
          PaymentRequestId.make("request-2"),
          new Map([["https://mint.example", 5]]),
        ],
      ]),
    );
  });

  it.each([
    ["a failed receive", { status: "error" as const }],
    ["my own payment of the request", { direction: "out" as const }],
    ["the row recording the request itself", { method: "cashu_chat" }],
    ["a receive in another unit", { unit: "usd" }],
  ])("leaves out %s", (_, overrides) => {
    expect(
      receivedSatByRequestId([receive("request-1", 21, overrides)]),
    ).toEqual(new Map());
  });
});

describe("earlierPaymentOf", () => {
  const operationId = OperationId.make("send-1");
  const payment = (status: "ok" | "pending") => ({
    id: transactionIdForOperation(operationId),
    contactId: null,
    createdAtSec: 1,
    detailsJson: JSON.stringify({ requestId: REQUEST_ID }),
    direction: "out" as const,
    method: "cashu_chat" as const,
    status,
  });
  const reusable = { requestId: REQUEST_ID, singleUse: false };

  it.each(["pending", "issued", "externalized"] as const)(
    "finds the unconfirmed payment while its send is %s",
    (status) => {
      expect(
        earlierPaymentOf(
          reusable,
          [payment("pending")],
          [{ id: operationId, status }],
        ),
      ).toEqual({ _tag: "Unconfirmed", operationId });
    },
  );

  it("stays unconfirmed until its send has synced, and clears once it was taken back", () => {
    const records = [payment("pending")];
    expect(earlierPaymentOf(reusable, records, [])).toEqual({
      _tag: "Unconfirmed",
      operationId: null,
    });
    expect(
      earlierPaymentOf(reusable, records, [
        { id: operationId, status: "returned" },
      ]),
    ).toBeNull();
  });

  it("counts a confirmed payment only against a single-use request", () => {
    const records = [payment("ok")];
    expect(
      earlierPaymentOf({ ...reusable, singleUse: true }, records, []),
    ).toEqual({ _tag: "Paid" });
    expect(earlierPaymentOf(reusable, records, [])).toBeNull();
  });
});

describe("transactionRequestStatus", () => {
  const requestRow: TransactionItem = {
    amount: 70,
    category: "cashu",
    contactId: null,
    createdAtSec: 1,
    details: { requestId: REQUEST_ID },
    direction: "in",
    error: null,
    fee: null,
    hiddenLabelIds: [],
    labelOperationId: null,
    hiddenReason: null,
    id: createIdFromString<"Transaction">("request-row"),
    isReturned: false,
    method: "cashu_chat",
    mint: null,
    note: null,
    pendingLabel: null,
    label: null,
    status: "ok",
    unit: "sat",
  };
  const receivedSat = (sat: number): ReceivedSatByRequestId =>
    new Map([[REQUEST_ID, new Map([["https://mint.example", sat]])]]);

  it("is paid only once its receives brought in its amount", () => {
    expect(
      transactionRequestStatus(requestRow, receivedSat(19), new Set()),
    ).toBe("pending");
    expect(
      transactionRequestStatus(requestRow, receivedSat(70), new Set()),
    ).toBe("paid");
  });
});

describe("foldPaidRequests", () => {
  const contactId = createIdFromString<"Contact">("payer");
  const record = (
    id: string,
    overrides: Partial<TransactionRecord>,
  ): TransactionRecord => ({
    id: createIdFromString<"Transaction">(id),
    ownerId: OwnerId.orThrow("AAAAAAAAAAAAAAAAAAAAAA"),
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    createdAtSec: 1,
    direction: "in",
    status: "ok",
    category: "cashu",
    amount: null,
    fee: null,
    method: "cashu_receive",
    note: null,
    detailsJson: JSON.stringify({ requestId: REQUEST_ID }),
    iconKind: null,
    contactId: null,
    mint: "https://mint.example",
    unit: "sat",
    error: null,
    pendingLabel: null,
    label: null,
    ...overrides,
  });
  const request = record("request", {
    amount: 100,
    contactId,
    method: "cashu_chat",
    label: "Birthday",
    note: "Dinner",
    detailsJson: JSON.stringify({
      requestId: REQUEST_ID,
      mintUrls: ["https://mint.example"],
    }),
  });
  const history = (records: readonly TransactionRecord[]) =>
    foldPaidRequests(
      buildTransactionHistory(records, []).transactions,
      receivedSatByRequestId(records),
    );
  const listed = (records: readonly TransactionRecord[]) =>
    history(records).flatMap(({ amount, createdAtSec, hiddenReason }) =>
      hiddenReason === null ? [[createdAtSec, amount]] : [],
    );

  it("lists the payment of a paid request at its own time, with the request's note, contact and label", () => {
    const transactions = history([
      request,
      record("receive", { amount: 100, createdAtSec: 5 }),
    ]);
    expect(transactions).toMatchObject([
      {
        amount: 100,
        contactId,
        createdAtSec: 5,
        hiddenReason: null,
        hiddenLabelIds: [request.id],
        label: "Birthday",
        method: "cashu_receive",
        note: "Dinner",
      },
      { method: "cashu_chat", hiddenReason: "paidRequest" },
    ]);
  });

  it("lists part payments beside the request until they bring in its amount", () => {
    const parts = [
      record("part-1", { amount: 30, createdAtSec: 2 }),
      record("part-2", { amount: 40, createdAtSec: 3 }),
    ];
    expect(listed([request, ...parts])).toEqual([
      [3, 40],
      [2, 30],
      [1, 100],
    ]);
    expect(
      listed([
        request,
        ...parts,
        record("part-3", { amount: 30, createdAtSec: 4 }),
      ]),
    ).toEqual([
      [4, 30],
      [3, 40],
      [2, 30],
    ]);
  });

  it("gives the request's label to its first payment, and its contact to none from an unknown sender", () => {
    const stranger = JSON.stringify({
      requestId: REQUEST_ID,
      unknownContactId: "unknown:stranger",
    });
    expect(
      history([
        request,
        record("part-1", { amount: 40, createdAtSec: 2 }),
        record("part-2", {
          amount: 60,
          createdAtSec: 3,
          detailsJson: stranger,
        }),
        record("elsewhere", {
          amount: 5,
          createdAtSec: 4,
          mint: "https://other.example",
        }),
      ]).slice(0, 3),
    ).toMatchObject([
      { amount: 5, contactId: null, label: null, note: null },
      { amount: 60, contactId: null, label: null, hiddenLabelIds: [] },
      { amount: 40, contactId, label: "Birthday" },
    ]);
  });

  it("lists an extra payment, and one at a mint the request did not list beside the open request", () => {
    expect(
      listed([
        request,
        record("receive", { amount: 100, createdAtSec: 2 }),
        record("extra", { amount: 100, createdAtSec: 3 }),
      ]),
    ).toEqual([
      [3, 100],
      [2, 100],
    ]);
    expect(
      listed([
        request,
        record("elsewhere", {
          amount: 100,
          createdAtSec: 2,
          mint: "https://other.example",
        }),
      ]),
    ).toEqual([
      [2, 100],
      [1, 100],
    ]);
  });
});
