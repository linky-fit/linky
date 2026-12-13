import {
  decodePaymentRequest,
  PaymentRequestId,
} from "@linky-fit/linkshu/payment-request";
import { createId, makeOnchainTransfersRepository } from "@linky-fit/linksync";
import {
  AppDataEvent,
  encodeNpub,
  encodeNsec,
  EventId,
  Outbox,
  OutboxRef,
  runLinkstr,
  Pubkey,
  RelayUrl,
  SignedPlainEvent,
  UnixSeconds,
} from "@linky-fit/linkstr";
import {
  makeIdentity,
  stubStorage,
  stubWrapTransport,
} from "@linky-fit/linkstr/testing";
import {
  encodeTransferUpdateColumn,
  ONCHAIN_CONFIG_IDENTIFIER,
  onchainConfigDraft,
  onchainTransferChannel,
  type OnchainConfig,
  type OnchainTransferUpdate,
} from "@linky-fit/onchain-transfer";
import { Effect, Stream } from "effect";
import { nip19 } from "nostr-tools";
import { describe, expect, it } from "vitest";
import { makeTestLinkyStore } from "../testing/linkyStore";
import {
  MAINNET_ADDRESS,
  REGTEST_ADDRESS,
  onchainConfigFixture,
  onchainTransferUpdateFixture,
  onchainTransferViewFixture,
} from "../testing/onchainTransfers";
import {
  newestOnchainConfig,
  newOnchainTransferProblem,
  onchainSendPaymentRequest,
  onchainTransferView,
  planOnchainTransfer,
  type NewOnchainTransferDraft,
} from "./onchainTransfers";
import { buildLinkstrConfig } from "./linkstrConfig";
import { buildCashuPaymentRequestMessage } from "./paymentRequestMessage";

const operator = makeIdentity().pubkey;
const config = onchainConfigFixture();
const NOW = 1_700_000_000;

const send: NewOnchainTransferDraft = {
  direction: "send",
  amount: 100_000,
  payoutAddress: REGTEST_ADDRESS,
};
const receive: NewOnchainTransferDraft = {
  direction: "receive",
  amount: null,
  payoutAddress: "",
};

type OnchainTransferIdOf = ReturnType<typeof createId<"OnchainTransfer">>;

const userNprofile = nip19.nprofileEncode({
  pubkey: makeIdentity().pubkey,
  relays: [],
});

interface StoredOnchainTransferOptions {
  readonly update?: (id: OnchainTransferIdOf) => OnchainTransferUpdate;
  /** The amount of the user's own request, for an on-chain receive of a fixed amount; none leaves it to the deposit. */
  readonly requestAmount?: number;
  readonly received?: number;
  readonly sentAtSec?: number;
  /** When the payment history paid the operator's request. */
  readonly paidAtSec?: number;
  readonly cancelledAtSec?: number;
  /** The payout Linky found on chain itself. */
  readonly payoutTxid?: string;
  readonly peer?: Pubkey;
}

/** Stores the planned transfer with what happened to it since, and reads it back as a view. */
const storedOnchainTransfer = (
  draft: NewOnchainTransferDraft,
  options: StoredOnchainTransferOptions = {},
) => {
  const transfers = makeOnchainTransfersRepository(makeTestLinkyStore().store);
  const id = createId<"OnchainTransfer">();
  const planned = planOnchainTransfer({
    draft,
    config,
    id,
    nowSec: NOW,
    operator: options.peer ?? operator,
    userPaymentRequest:
      draft.direction === "receive"
        ? buildCashuPaymentRequestMessage({
            amount: options.requestAmount ?? null,
            mintUrls: [config.mintUrl],
            recipientNprofile: userNprofile,
            requestId: PaymentRequestId.make(id),
          })
        : null,
  });
  if (planned === null) throw new Error("unplannable draft");
  Effect.runSync(transfers.insert(planned.row));
  const { update, sentAtSec, cancelledAtSec, payoutTxid } = options;
  Effect.runSync(
    transfers.update(id, {
      ...(update === undefined
        ? {}
        : {
            updateJson: encodeTransferUpdateColumn(update(id)),
          }),
      ...(sentAtSec === undefined ? {} : { sentAtSec }),
      ...(cancelledAtSec === undefined ? {} : { cancelledAtSec }),
      ...(payoutTxid === undefined ? {} : { payoutTxid }),
    }),
  );
  const [record] = Effect.runSync(transfers.all);
  const byRequestId = (value: number | undefined) =>
    new Map(value === undefined ? [] : [[PaymentRequestId.make(id), value]]);
  return onchainTransferView(record, operator, {
    paidAtSec: byRequestId(options.paidAtSec),
    received: new Map(
      options.received === undefined
        ? []
        : [
            [
              PaymentRequestId.make(id),
              new Map([[config.mintUrl, options.received]]),
            ],
          ],
    ),
  });
};

const accepted = (id: OnchainTransferIdOf) => onchainTransferUpdateFixture(id);

describe("onchainTransferView", () => {
  it("waits for the operator until an update arrives, at the fee the request was made at, on top of the amount", () => {
    expect(storedOnchainTransfer(send)).toMatchObject({
      phase: "waitingForDetails",
      amount: 100_000,
      fee: 1_000,
      sendAmount: 101_000,
      payoutAddress: REGTEST_ADDRESS,
    });
  });

  it("is sent once the payment history paid the operator's request, though the sent time was never stored", () => {
    expect(
      storedOnchainTransfer(send, { update: accepted, paidAtSec: NOW })?.phase,
    ).toBe("sent");
  });

  it("holds a receive of any amount at the config's minimum until the deposit sets the terms", () => {
    expect(storedOnchainTransfer(receive)).toMatchObject({
      phase: "waitingForDetails",
      anyAmount: true,
      amount: 100_000,
      fee: 1_000,
      sendAmount: 101_000,
    });
    const deposited = storedOnchainTransfer(receive, {
      update: (id) =>
        onchainTransferUpdateFixture(id, {
          status: "fundsSeen",
          fee: 1_486,
          sendAmount: 150_000,
          receivedAmount: 150_000,
        }),
    });
    expect(deposited).toMatchObject({
      phase: "depositSeen",
      amount: 148_514,
      fee: 1_486,
      sendAmount: 150_000,
    });
  });

  it("completes an on-chain receive once the request named by the transfer id received what the terms give", () => {
    const update = (id: OnchainTransferIdOf) =>
      onchainTransferUpdateFixture(id, {
        status: "fundsReceived",
        fee: 1_486,
        sendAmount: 150_000,
        receivedAmount: 150_000,
      });
    expect(storedOnchainTransfer(receive, { update })?.phase).toBe(
      "waitingForEcash",
    );
    expect(
      storedOnchainTransfer(receive, { update, received: 148_513 })?.phase,
    ).toBe("waitingForEcash");
    expect(
      storedOnchainTransfer(receive, { update, received: 148_514 })?.phase,
    ).toBe("completed");
  });

  it("completes a receive of a fixed amount only at the amount of the user's own request", () => {
    const update = (id: OnchainTransferIdOf) =>
      onchainTransferUpdateFixture(id, {
        status: "fundsReceived",
        fee: 0,
        sendAmount: 1,
      });
    const fixed = storedOnchainTransfer(receive, {
      update,
      requestAmount: 100_000,
      received: 1,
    });
    expect(fixed).toMatchObject({ phase: "waitingForEcash", anyAmount: false });
  });
});

describe("newOnchainTransferProblem", () => {
  it("accepts a payout address of the config's network only", () => {
    expect(newOnchainTransferProblem(send, config)).toBeNull();
    expect(
      newOnchainTransferProblem(
        { ...send, payoutAddress: MAINNET_ADDRESS },
        config,
      ),
    ).toBe("payoutAddressInvalid");
    expect(
      newOnchainTransferProblem({ ...send, payoutAddress: " " }, config),
    ).toBe("payoutAddressMissing");
  });
});

const configEvent = (
  author: Pubkey,
  config: OnchainConfig,
  createdAtSec: number,
): AppDataEvent => {
  const eventId = EventId.make(createdAtSec.toString(16).padStart(64, "0"));
  const createdAt = UnixSeconds.make(createdAtSec);
  const { content } = onchainConfigDraft(config);
  const tags = [["d", ONCHAIN_CONFIG_IDENTIFIER]];
  return new AppDataEvent({
    eventId,
    author,
    identifier: ONCHAIN_CONFIG_IDENTIFIER,
    tags,
    content,
    createdAt,
    event: new SignedPlainEvent({
      id: eventId,
      pubkey: author,
      created_at: createdAt,
      kind: 30078,
      tags,
      content,
      sig: "cd".repeat(64),
    }),
  });
};

describe("newestOnchainConfig", () => {
  it("reads the operator's newest config and ignores anyone else's", () => {
    const paused = onchainConfigFixture({ paused: true });
    const stranger = makeIdentity().pubkey;
    expect(
      newestOnchainConfig(
        [
          configEvent(operator, config, 1),
          configEvent(stranger, onchainConfigFixture({ feeBasisPoints: 0 }), 3),
          configEvent(operator, paused, 2),
        ],
        operator,
      ),
    ).toEqual(paused);
    expect(
      newestOnchainConfig([configEvent(stranger, config, 1)], operator),
    ).toBeNull();
  });
});

it("delivers a request and cancellation in order to an operator without a published inbox", async () => {
  const write = RelayUrl.make("wss://operator.test");
  const runtime = buildLinkstrConfig({
    nsec: encodeNsec(makeIdentity().secretKey),
    onchainOperator: { npub: encodeNpub(operator), pubkey: operator },
    fetchRelays: [write],
    nostrRelays: {
      allowInsecureLocalhostRelays: false,
      pinnedRelays: [],
      searchRelays: [],
    },
    inboxCursors: null,
    inspector: false,
    storage: stubStorage(),
  });
  const id = createId<"OnchainTransfer">();
  const planned = planOnchainTransfer({
    draft: receive,
    config,
    id,
    nowSec: NOW,
    operator,
    userPaymentRequest: buildCashuPaymentRequestMessage({
      amount: null,
      mintUrls: [config.mintUrl],
      recipientNprofile: userNprofile,
      requestId: PaymentRequestId.make(id),
    }),
  });
  if (!runtime || !planned) throw new Error("expected a configured transfer");
  const results = await runLinkstr(
    {
      ...runtime,
      transport: stubWrapTransport([], (_, relay) => relay === write, {
        fetch: () => Effect.succeed([]),
      }),
    },
    Effect.gen(function* () {
      const outbox = yield* Outbox;
      for (const command of [
        planned.request,
        { v: 1, type: "cancel", transferId: id },
      ] as const) {
        yield* outbox.enqueue(
          {
            _tag: "appMessage",
            draft: onchainTransferChannel.draft(operator, command),
          },
          OutboxRef.make(command.type),
        );
      }
      return yield* Stream.runCollect(Stream.take(outbox.results, 2));
    }),
  );
  expect(results.map(({ ref, _tag }) => [ref, _tag])).toEqual([
    ["request", "OutboxJobSucceeded"],
    ["cancel", "OutboxJobSucceeded"],
  ]);
});

describe("onchainSendPaymentRequest", () => {
  it("asks for the amount plus the fee at the config's mint, to the operator, under the transfer id", () => {
    const transfer = onchainTransferViewFixture();
    const relays = [RelayUrl.make("wss://operator.test")];
    const decoded = decodePaymentRequest(
      onchainSendPaymentRequest(transfer, config.mintUrl, operator, relays),
    );
    expect(decoded).toMatchObject({
      amount: 101_000,
      unit: "sat",
      mints: [config.mintUrl],
      id: transfer.id,
    });
    expect(decoded?.transports).toEqual([
      expect.objectContaining({
        type: "nostr",
        target: nip19.nprofileEncode({ pubkey: operator, relays }),
      }),
    ]);
  });
});
