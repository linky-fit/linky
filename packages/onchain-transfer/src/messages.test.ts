import { AppMessageReceived, RumorId, UnixSeconds } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { createId } from "@linky-fit/domain";
import { Option } from "effect";
import {
  decodeTransferUpdateColumn,
  encodeTransferUpdateColumn,
  newerTransferUpdate,
  onchainTransferChannel,
  type OnchainTransferMessage,
  type OnchainTransferRequest,
  type OnchainTransferUpdate,
} from "./messages";

const transferId = createId<"OnchainTransfer">();
const txid = "a".repeat(64);
const user = makeIdentity();
const operator = makeIdentity();

const sendRequest: OnchainTransferRequest = {
  v: 1,
  type: "request",
  transferId,
  direction: "send",
  amount: 100_000,
  feeBasisPoints: 100,
  payoutAddress: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
};

const receiveRequest: OnchainTransferRequest = {
  v: 1,
  type: "request",
  transferId,
  direction: "receive",
  amount: 250_000,
  feeBasisPoints: 100,
  refund: { to: "sender" },
  paymentRequest: "creqA1234",
};

const update = (
  overrides: Partial<OnchainTransferUpdate> = {},
): OnchainTransferUpdate => ({
  v: 1,
  type: "update",
  transferId,
  revision: 1,
  status: "accepted",
  fee: 1_000,
  sendAmount: 101_000,
  ...overrides,
});

const received = (content: string) =>
  new AppMessageReceived({
    messageId: RumorId.make("ab".repeat(32)),
    from: user.pubkey,
    app: onchainTransferChannel.app,
    content,
    clientId: null,
    sentAt: UnixSeconds.make(1_700_000_000),
  });

const roundTrip = (message: OnchainTransferMessage) =>
  onchainTransferChannel.decode(
    received(onchainTransferChannel.draft(operator.pubkey, message).content),
  );

describe("transfer messages", () => {
  it.each<[string, OnchainTransferMessage]>([
    ["a send request", sendRequest],
    [
      "a request refunding to an address",
      { ...receiveRequest, refund: { to: "address", address: "bc1qtest" } },
    ],
    [
      "a full update",
      update({
        status: "fundsSeen",
        depositAddress: "bc1ptest",
        paymentRequest: "creqA5678",
        txid,
        confirmations: 1,
        receivedAmount: 100_000,
        refundTxid: txid,
        reason: "Paid late",
      }),
    ],
  ])("round-trips %s", (_, message) => {
    expect(roundTrip(message)).toEqual(Option.some(message));
  });

  const valid = JSON.stringify(sendRequest);
  it.each([
    ["another version", JSON.stringify({ ...sendRequest, v: 2 })],
    [
      "fee basis points above 10000",
      JSON.stringify({ ...sendRequest, feeBasisPoints: 10_001 }),
    ],
  ])("rejects %s", (_, content) => {
    expect(content).not.toBe(valid);
    expect(onchainTransferChannel.decode(received(content))).toEqual(
      Option.none(),
    );
  });

  it("ignores fields a newer release added", () => {
    const content = JSON.stringify({ ...update(), futureField: 1 });
    expect(onchainTransferChannel.decode(received(content))).toEqual(
      Option.some(update()),
    );
  });
});

describe("newerTransferUpdate", () => {
  it("keeps the current update for a replay or an older revision", () => {
    const current = update({ revision: 2, status: "fundsReceived" });
    expect(newerTransferUpdate(current, update({ revision: 2 }))).toBe(current);
    expect(newerTransferUpdate(current, update({ revision: 1 }))).toBe(current);
  });
});

describe("update column", () => {
  it("round-trips the update without its payment request", () => {
    const column = encodeTransferUpdateColumn(
      update({ paymentRequest: "creqA5678", txid }),
    );
    expect(column).not.toContain("creqA5678");
    expect(decodeTransferUpdateColumn(column)).toEqual(update({ txid }));
  });

  const fullest = update({
    status: "refunded",
    depositAddress: "b".repeat(100),
    txid,
    confirmations: 1_000_000,
    receivedAmount: 2_100_000_000_000_000,
    refundTxid: txid,
  });

  it("shortens a reason whose JSON escapes would overflow the column", () => {
    const column = encodeTransferUpdateColumn({
      ...fullest,
      reason: '"'.repeat(500),
    });
    expect(column.length).toBeLessThanOrEqual(1000);
    const decoded = decodeTransferUpdateColumn(column);
    expect(decoded).toMatchObject({
      ...fullest,
      reason: expect.stringMatching(/^"+$/),
    });
  });
});
