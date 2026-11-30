import {
  createId,
  makeOnchainTransfersRepository,
  type OnchainTransfersRepository,
} from "@linky-fit/linksync";
import { planOnchainTransfer } from "@linky-fit/linky-core/lib/onchainTransfers";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import {
  onchainConfigFixture,
  onchainTransferUpdateFixture,
  REGTEST_ADDRESS,
} from "@linky-fit/linky-core/testing/onchainTransfers";
import {
  AppMessageReceived,
  Pubkey,
  RumorId,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  decodeTransferUpdateColumn,
  onchainTransferChannel,
  type OnchainTransferMessage,
} from "@linky-fit/onchain-transfer";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { applyOnchainOperatorUpdate } from "./applyOperatorUpdate";

const me = makeIdentity().pubkey;
const operator = Pubkey.make(makeIdentity().pubkey);

const received = (message: OnchainTransferMessage, seq: number) =>
  new AppMessageReceived({
    messageId: RumorId.make(seq.toString(16).padStart(64, "0")),
    from: operator,
    app: onchainTransferChannel.app,
    content: onchainTransferChannel.draft(me, message).content,
    clientId: null,
    sentAt: UnixSeconds.make(1_700_000_000),
  });

describe("applyOnchainOperatorUpdate", () => {
  it("stores the higher revision when two deliveries for one transfer overlap", async () => {
    const stored = makeOnchainTransfersRepository(makeTestLinkyStore().store);
    const id = createId<"OnchainTransfer">();
    const planned = planOnchainTransfer({
      draft: { direction: "receive", amount: null, payoutAddress: "" },
      config: onchainConfigFixture(),
      id,
      nowSec: 1_700_000_000,
      operator,
      userPaymentRequest: "creqAuser",
    });
    if (planned === null) throw new Error("unplannable transfer");
    Effect.runSync(stored.insert(planned.row));
    // Evolu reads are asynchronous: the next delivery starts before this read returns.
    const transfers: OnchainTransfersRepository = {
      ...stored,
      byId: (transferId) =>
        Effect.tap(stored.byId(transferId), () =>
          Effect.promise(() => new Promise((resolve) => setTimeout(resolve))),
        ),
    };
    const seen = onchainTransferUpdateFixture(id, {
      revision: 2,
      status: "fundsSeen",
      depositAddress: REGTEST_ADDRESS,
      confirmations: 1,
    });
    const accepted = onchainTransferUpdateFixture(id, {
      revision: 1,
      depositAddress: REGTEST_ADDRESS,
    });

    await Promise.all([
      applyOnchainOperatorUpdate(received(seen, 1), { operator, transfers }),
      applyOnchainOperatorUpdate(received(accepted, 2), {
        operator,
        transfers,
      }),
    ]);

    const row = Effect.runSync(stored.byId(id));
    expect(decodeTransferUpdateColumn(row?.updateJson ?? null)).toMatchObject({
      revision: 2,
      status: "fundsSeen",
    });
  });
});
