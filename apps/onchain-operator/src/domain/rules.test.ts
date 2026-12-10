import { createId } from "@linky-fit/domain";
import {
  encodeNostrPaymentRequest,
  PaymentRequestId,
} from "@linky-fit/linkshu";
import { encodeNprofile } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  EsploraError,
  type EsploraTransaction,
  type OnchainTransferRequest,
  type OnchainTransferUpdate,
} from "@linky-fit/onchain-transfer";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { OperatorProfile } from "./profile";
import {
  checkPayout,
  depositProgress,
  firstUnusedAddressIndex,
  isTransferEcash,
  isTxidOfAnotherTransfer,
  nextUpdate,
  refundPaid,
  requestDenyReason,
  depositAddressIndexFor,
} from "./rules";
import type { OperatorTransfer } from "./transfer";

const mint = "http://localhost:3338";
const user = makeIdentity().pubkey;
const other = makeIdentity().pubkey;
const payoutAddress =
  "bcrt1p8wpt9v4frpf3tkn0srd97pksgsxc5hs52lafxwru9kgeephvs7rqjeprhg";
const transferId = createId<"OnchainTransfer">();

const profile: OperatorProfile = {
  name: "On-chain operator",
  xpub: "tpub",
  sendFeeBasisPoints: 100,
  receiveFeeBasisPoints: 100,
  paused: false,
  description: "",
  amounts: [100_000, 250_000],
  maxReceiveAmount: 300_000,
  minReceiveAmount: 100_000,
  minClientVersion: null,
  watchers: [],
  picture: null,
};

const userRequest = (args: {
  readonly amount?: number | null;
  readonly id?: string;
  readonly mints?: readonly string[];
}) =>
  encodeNostrPaymentRequest({
    amount: args.amount === undefined ? 100_000 : args.amount,
    mintUrls: args.mints ?? [mint],
    recipientNprofile: encodeNprofile(user, []),
    requestId: PaymentRequestId.make(args.id ?? transferId),
  });

const send: OnchainTransferRequest = {
  v: 1,
  type: "request",
  transferId,
  direction: "send",
  amount: 100_000,
  feeBasisPoints: 100,
  payoutAddress,
};

const receive: OnchainTransferRequest = {
  v: 1,
  type: "request",
  transferId,
  direction: "receive",
  amount: 100_000,
  feeBasisPoints: 100,
  refund: { to: "sender" },
  paymentRequest: userRequest({}),
};

const denyReason = (
  request: OnchainTransferRequest,
  overrides: Partial<OperatorProfile> = {},
) =>
  requestDenyReason({
    request,
    profile: { ...profile, ...overrides },
    network: "regtest",
    mintUrl: mint,
  });

describe("requestDenyReason", () => {
  it("denies an amount outside the buckets and a fee other than the current one", () => {
    expect(denyReason({ ...send, amount: 123_456 })).toMatch(
      /not one of the offered amounts/u,
    );
    expect(denyReason(send, { sendFeeBasisPoints: 150 })).toMatch(
      /fee is now 1.5 %/u,
    );
  });

  it("takes each direction at its own fee, and at the higher one a Linky without fees per direction requests at", () => {
    const fees = { sendFeeBasisPoints: 200, receiveFeeBasisPoints: 50 };
    expect(denyReason({ ...send, feeBasisPoints: 200 }, fees)).toBeNull();
    expect(denyReason({ ...receive, feeBasisPoints: 50 }, fees)).toBeNull();
    expect(denyReason({ ...receive, feeBasisPoints: 200 }, fees)).toBeNull();
    expect(denyReason({ ...receive, feeBasisPoints: 100 }, fees)).toMatch(
      /fee is now 0.5 %/u,
    );
    expect(denyReason({ ...send, feeBasisPoints: 50 }, fees)).toMatch(
      /fee is now 2 %/u,
    );
  });

  it("takes an on-chain receive of any amount up to the maximum", () => {
    const receiveOf = (amount: number) => ({
      ...receive,
      amount,
      paymentRequest: userRequest({ amount }),
    });
    expect(denyReason(receiveOf(123_456))).toBeNull();
    expect(denyReason(receiveOf(300_000))).toBeNull();
    expect(denyReason(receiveOf(300_001))).toMatch(
      /most you can receive is 300000 sat/u,
    );
  });

  it("denies addresses of another network", () => {
    const mainnet = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
    expect(denyReason({ ...send, payoutAddress: mainnet })).toMatch(
      /payout address/u,
    );
    expect(
      denyReason({
        ...receive,
        refund: { to: "address", address: mainnet },
      }),
    ).toMatch(/refund address/u);
  });

  it("denies a payment request the payout cannot pay", () => {
    const withRequest = (paymentRequest: string) =>
      denyReason({ ...receive, paymentRequest });
    expect(withRequest("creqAnonsense")).toMatch(/does not decode/u);
    expect(
      withRequest(userRequest({ id: createId<"OnchainTransfer">() })),
    ).toMatch(/does not name this transfer/u);
    expect(withRequest(userRequest({ amount: 99_000 }))).toMatch(
      /must ask for 100000 sat/u,
    );
    expect(withRequest(userRequest({ amount: 101_000 }))).toMatch(
      /must ask for 100000 sat/u,
    );
    expect(
      withRequest(userRequest({ mints: ["https://mint.example"] })),
    ).toMatch(/payable at/u);
    expect(withRequest(userRequest({ mints: [`${mint}/`] }))).toBeNull();
  });
});

const transferOf = (
  overrides: Partial<OperatorTransfer> = {},
): OperatorTransfer => ({
  id: transferId,
  createdAtSec: 1_700_000_000,
  user,
  direction: "receive",
  amount: 100_000,
  feeBasisPoints: 100,
  payoutAddress: null,
  refund: { to: "sender" },
  userPaymentRequest: null,
  operatorPaymentRequest: null,
  depositAddress: payoutAddress,
  addressIndex: 0,
  ecashSendId: null,
  update: null,
  userCancelledAtSec: null,
  closedByHand: null,
  isTest: false,
  ...overrides,
});

const updateOf = (
  overrides: Partial<OnchainTransferUpdate>,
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

const txOf = (
  outputs: readonly (readonly [string, number])[],
): EsploraTransaction => ({
  txid: "ef".repeat(32),
  vout: outputs.map(([address, value]) => ({
    scriptpubkey_address: address,
    value,
  })),
  status: { confirmed: true, block_height: 100 },
});

describe("firstUnusedAddressIndex", () => {
  const addressAt = (index: number) => `address-${index}`;

  it("fails when Esplora cannot tell, and gives up after 1000 used addresses", async () => {
    const failing = {
      addressTransactions: () =>
        Effect.fail(new EsploraError({ url: "", message: "offline" })),
    };
    await expect(
      Effect.runPromise(firstUnusedAddressIndex(0, addressAt, failing)),
    ).rejects.toThrow();
    const allUsed = { addressTransactions: () => Effect.succeed([txOf([])]) };
    expect(
      await Effect.runPromise(firstUnusedAddressIndex(0, addressAt, allUsed)),
    ).toBeNull();
  });
});

describe("depositAddressIndexFor", () => {
  const addressAt = (index: number) => `address-${index}`;
  const used = (indexes: readonly number[]) => ({
    addressTransactions: (address: string) =>
      Effect.succeed(
        indexes.map(addressAt).includes(address) ? [txOf([])] : [],
      ),
  });
  const receiveAt = (
    addressIndex: number,
    overrides: Partial<OperatorTransfer> = {},
  ) =>
    transferOf({
      id: createId<"OnchainTransfer">(),
      depositAddress: addressAt(addressIndex),
      addressIndex,
      update: updateOf({ status: "cancelled" }),
      ...overrides,
    });
  const pick = (
    transfers: readonly OperatorTransfer[],
    usedIndexes: readonly number[] = [],
  ) =>
    Effect.runPromise(
      depositAddressIndexFor(user, transfers, addressAt, used(usedIndexes)),
    );

  it("takes a fresh address once the reserved one has history or derives from another key", async () => {
    expect(await pick([receiveAt(0), receiveAt(1, { user: other })], [0])).toBe(
      2,
    );
    expect(
      await pick([receiveAt(0, { depositAddress: "from-an-old-key" })]),
    ).toBe(1);
  });
});

describe("nextUpdate", () => {
  it("refuses a move the status rules forbid", () => {
    expect(nextUpdate(transferOf(), "completed")).toBeNull();
    expect(
      nextUpdate(
        transferOf({ update: updateOf({ status: "denied" }) }),
        "accepted",
      ),
    ).toBeNull();
    expect(
      nextUpdate(
        transferOf({ update: updateOf({ status: "fundsReceived" }) }),
        "cancelled",
      ),
    ).toBeNull();
  });
});

describe("depositProgress", () => {
  const accepted = transferOf({ update: updateOf({ status: "accepted" }) });
  const deposit = (confirmations: number, receivedSat = 101_000) => ({
    receivedSat,
    confirmations,
    txids: ["cd".repeat(32)],
  });

  it("keeps a confirmed deposit short of the amount plus the fee seen, and stops repeating it", () => {
    const short = depositProgress(accepted, deposit(2, 50_000));
    expect(short).toEqual({
      status: "fundsSeen",
      txid: "cd".repeat(32),
      confirmations: 2,
      receivedAmount: 50_000,
    });
    const seen = transferOf({
      update: updateOf({
        status: "fundsSeen",
        txid: "cd".repeat(32),
        ...short,
      }),
    });
    expect(depositProgress(seen, deposit(6, 50_000))).toBeNull();
    expect(depositProgress(seen, deposit(2, 101_000))?.status).toBe(
      "fundsReceived",
    );
  });

  describe("of an on-chain receive of any amount", () => {
    const limits = { minReceiveAmount: 100_000, maxReceiveAmount: 300_000 };
    const anyAmount = transferOf({
      userPaymentRequest: userRequest({ amount: null }),
      update: updateOf({ status: "accepted" }),
    });

    it("prices the deposit and needs the smallest receive with its fee", () => {
      expect(depositProgress(anyAmount, deposit(2, 150_000), limits)).toEqual({
        status: "fundsReceived",
        txid: "cd".repeat(32),
        confirmations: 2,
        receivedAmount: 150_000,
        fee: 1_486,
        sendAmount: 150_000,
      });
      expect(
        depositProgress(anyAmount, deposit(2, 400_000), limits),
      ).toMatchObject({
        status: "fundsReceived",
        fee: 3_000,
        sendAmount: 303_000,
      });
      expect(depositProgress(anyAmount, deposit(2, 100_999), limits)).toEqual({
        status: "fundsSeen",
        txid: "cd".repeat(32),
        confirmations: 2,
        receivedAmount: 100_999,
      });
    });
  });
});

describe("checkPayout", () => {
  const tx = {
    txid: "ef".repeat(32),
    vout: [
      { scriptpubkey_address: payoutAddress, value: 60_000 },
      { scriptpubkey_address: "bcrt1qother", value: 500_000 },
      { scriptpubkey_address: payoutAddress, value: 39_000 },
    ],
    status: { confirmed: false },
  };

  it("sums every output paying the payout address", () => {
    expect(checkPayout(tx, payoutAddress, 99_000)).toEqual({
      ok: true,
      paid: 99_000,
    });
    expect(checkPayout(tx, payoutAddress, 99_001)).toEqual({
      ok: false,
      paid: 99_000,
    });
  });
});

describe("refundPaid", () => {
  const sender = "bcrt1qsender";
  const refundAddress = "bcrt1qrefund";
  const deposit: EsploraTransaction = {
    ...txOf([[payoutAddress, 50_000]]),
    vin: [
      { prevout: { scriptpubkey_address: sender } },
      { prevout: { scriptpubkey_address: sender } },
      { prevout: null },
    ],
  };
  const unrelated: EsploraTransaction = {
    ...txOf([["bcrt1qelsewhere", 1]]),
    vin: [{ prevout: { scriptpubkey_address: refundAddress } }],
  };
  const refundTx = txOf([
    [sender, 49_000],
    [refundAddress, 48_000],
    ["bcrt1qchange", 10_000],
  ]);

  it("sums what the refund pays the addresses the deposit came from", () => {
    expect(refundPaid(transferOf(), refundTx, [deposit, unrelated])).toBe(
      49_000,
    );
    expect(
      refundPaid(transferOf({ depositAddress: null }), refundTx, [deposit]),
    ).toBe(0);
  });
});

describe("isTransferEcash", () => {
  it("takes only sats at the transfer mint, however its url is written", () => {
    expect(isTransferEcash({ mint, unit: "sat" }, mint)).toBe(true);
    expect(isTransferEcash({ mint: `${mint}/`, unit: "sat" }, mint)).toBe(true);
    expect(
      isTransferEcash({ mint: "https://other.mint", unit: "sat" }, mint),
    ).toBe(false);
    expect(isTransferEcash({ mint, unit: "usd" }, mint)).toBe(false);
    expect(isTransferEcash({ mint: null, unit: "sat" }, mint)).toBe(false);
  });
});

describe("isTxidOfAnotherTransfer", () => {
  const txid = "ab".repeat(32);
  const other = createId<"OnchainTransfer">();

  it("finds the transaction on another transfer's payout or refund only", () => {
    const paid = transferOf({
      id: other,
      update: updateOf({ status: "completed", txid }),
    });
    const refunded = transferOf({
      id: other,
      update: updateOf({ status: "refunded", refundTxid: txid }),
    });
    expect(isTxidOfAnotherTransfer([paid], transferId, txid)).toBe(true);
    expect(isTxidOfAnotherTransfer([refunded], transferId, txid)).toBe(true);
    expect(isTxidOfAnotherTransfer([paid], other, txid)).toBe(false);
    expect(isTxidOfAnotherTransfer([paid], transferId, "cd".repeat(32))).toBe(
      false,
    );
  });
});
