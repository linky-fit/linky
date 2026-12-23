import {
  encodePaymentRequestPayload,
  PaymentRequestId,
} from "@linky-fit/linkshu/payment-request";
import { encode } from "cbor-x";
import { nip19 } from "nostr-tools";
import { describe, expect, it } from "vitest";
import type { LocalNostrMessage } from "../types/appTypes";
import { encodeBase64Url } from "../utils/base64";
import { buildCashuPaymentRequestMessage } from "./paymentRequestMessage";
import {
  hasPendingPaymentFor,
  paymentRequestAnswersByRumorId,
  receivedSatByRequestId,
  requestIdFulfilledBy,
  transactionRequestStatus,
  type ReceivedSatByRequestId,
} from "./paymentRequestStatus";
import type { TransactionItem } from "./transactionHistory";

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

  describe("a request I sent, with receives naming its id", () => {
    const answeredWith = (
      received: ReceivedSatByRequestId,
      amount: number | null = 21,
    ) =>
      statusOf(
        [
          row("req", "out", request(REQUEST_ID, amount), 1),
          row("pay", "in", payload(REQUEST_ID), 2),
        ],
        received,
      );

    it.each([
      [
        "less than asked reached the wallet",
        new Map([[REQUEST_ID, new Map([["https://mint.example", 20]])]]),
        "requested",
      ],
      [
        "the asked amount reached the wallet",
        new Map([[REQUEST_ID, new Map([["https://mint.example", 21]])]]),
        "paid",
      ],
      [
        "only another request's payment reached the wallet",
        new Map([
          [
            PaymentRequestId.make("other"),
            new Map([["https://mint.example", 21]]),
          ],
        ]),
        "requested",
      ],
    ] as const)("when %s it is %s", (_, received, status) => {
      expect(answeredWith(received)).toBe(status);
    });

    it("without an amount is paid by any amount that reached the wallet", () => {
      expect(answeredWith(new Map(), null)).toBe("requested");
      expect(
        answeredWith(
          new Map([[REQUEST_ID, new Map([["https://mint.example", 1]])]]),
          null,
        ),
      ).toBe("paid");
    });
  });

  it("ignores an incoming payload naming another request id, even as a reply", () => {
    expect(
      statusOf(
        [
          row("req", "out", request(REQUEST_ID), 1),
          row("pay", "in", payload(PaymentRequestId.make("other")), 2, "req"),
        ],
        new Map(),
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
    ["it is a bare token", { ...incoming, content: "cashuBfaketoken" }, "out"],
  ] as const)("links nothing when %s", (_, payment, requestDirection) => {
    expect(
      requestIdFulfilledBy(payment, [
        { content: request(REQUEST_ID), direction: requestDirection },
      ]),
    ).toBeNull();
  });
});

type ReceiveRecord = Parameters<typeof receivedSatByRequestId>[0][number];

describe("receivedSatByRequestId", () => {
  const detailsJson = (requestId: string | null) =>
    requestId === null ? null : JSON.stringify({ requestId });
  const receive = (
    requestId: string | null,
    amount: number | null,
    overrides: Partial<ReceiveRecord> = {},
  ): ReceiveRecord => ({
    amount,
    detailsJson: detailsJson(requestId),
    direction: "in",
    mint: "https://mint.example",
    method: "cashu_receive",
    status: "ok",
    unit: "sat",
    ...overrides,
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
    hiddenReason: null,
    id: "request-row",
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

  it("keeps a request pending while its receives fall short of its amount", () => {
    expect(
      transactionRequestStatus(requestRow, receivedSat(19), new Set()),
    ).toBe("pending");
  });

  it("is paid once its receives brought in its amount", () => {
    expect(
      transactionRequestStatus(requestRow, receivedSat(70), new Set()),
    ).toBe("paid");
  });
});
