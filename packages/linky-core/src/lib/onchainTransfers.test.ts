import {
  decodePaymentRequest,
  PaymentRequestId,
} from "@linky-fit/linkshu/payment-request";
import {
  createId,
  makeOnchainTransfersRepository,
  type OnchainTransferId,
} from "@linky-fit/linksync";
import {
  AppDataEvent,
  AppMessageReceived,
  EventId,
  Pubkey,
  RumorId,
  SignedPlainEvent,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import * as OT from "@linky-fit/onchain-transfer";
import { Effect } from "effect";
import { nip19 } from "nostr-tools";
import { describe, expect, it, vi } from "vitest";
import { makeTestLinkyStore } from "../testing/linkyStore";
import {
  MAINNET_ADDRESS,
  REGTEST_ADDRESS,
  onchainConfigFixture,
  onchainTransferUpdateFixture,
  onchainTransferViewFixture,
} from "../testing/onchainTransfers";
import { checkOnchainPayouts } from "./onchainPayouts";
import { withOnchainTransfers } from "./onchainTransferHistory";
import { applyOnchainTransferAppMessage } from "./onchainTransferInbox";
import {
  newestOnchainConfig,
  newOnchainTransferProblem,
  onchainSendPaymentRequest,
  onchainTransferView,
  planOnchainTransfer,
  type NewOnchainTransferDraft,
} from "./onchainTransfers";
import { buildCashuPaymentRequestMessage } from "./paymentRequestMessage";
import type { TransactionItem } from "./transactionHistory";

const operator = Pubkey.make(makeIdentity().pubkey);
const me = makeIdentity().pubkey;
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
const userNprofile = nip19.nprofileEncode({ pubkey: me, relays: [] });

const stored = (
  draft: NewOnchainTransferDraft,
  opts: {
    update?: (id: OnchainTransferId) => OT.OnchainTransferUpdate;
    requestAmount?: number;
    received?: number;
    paidAtSec?: number;
  } = {},
) => {
  const repo = makeOnchainTransfersRepository(makeTestLinkyStore().store);
  const id = createId<"OnchainTransfer">();
  const planned = planOnchainTransfer({
    draft,
    config,
    id,
    nowSec: NOW,
    operator,
    userPaymentRequest:
      draft.direction === "receive"
        ? buildCashuPaymentRequestMessage({
            amount: opts.requestAmount ?? null,
            mintUrls: [config.mintUrl],
            recipientNprofile: userNprofile,
            requestId: PaymentRequestId.make(id),
          })
        : null,
  })!;
  Effect.runSync(repo.insert(planned.row));
  if (opts.update)
    Effect.runSync(
      repo.update(id, {
        updateJson: OT.encodeTransferUpdateColumn(opts.update(id)),
      }),
    );
  const [record] = Effect.runSync(repo.all);
  const mapOf = (v?: number) =>
    new Map(v === undefined ? [] : [[PaymentRequestId.make(id), v]]);
  return onchainTransferView(record, operator, {
    paidAtSec: mapOf(opts.paidAtSec),
    received: mapOf(opts.received),
  });
};

describe("onchain transfers", () => {
  it("computes send/receive views, fees, any-amount deposit terms, and NUT-18 receive completion", () => {
    expect(stored(send)).toMatchObject({
      phase: "waitingForDetails",
      amount: 100_000,
      fee: 1_000,
      sendAmount: 101_000,
      payoutAddress: REGTEST_ADDRESS,
    });
    expect(
      stored(send, { update: onchainTransferUpdateFixture, paidAtSec: NOW })
        ?.phase,
    ).toBe("sent");
    expect(stored(receive)).toMatchObject({
      phase: "waitingForDetails",
      anyAmount: true,
      amount: 100_000,
      fee: 1_000,
      sendAmount: 101_000,
    });
    const terms =
      (status: "fundsSeen" | "fundsReceived") => (id: OnchainTransferId) =>
        onchainTransferUpdateFixture(id, {
          status,
          fee: 1_486,
          sendAmount: 150_000,
          receivedAmount: 150_000,
        });
    expect(stored(receive, { update: terms("fundsSeen") })).toMatchObject({
      phase: "depositSeen",
      amount: 148_514,
      fee: 1_486,
      sendAmount: 150_000,
    });
    expect(stored(receive, { update: terms("fundsReceived") })?.phase).toBe(
      "waitingForEcash",
    );
    expect(
      stored(receive, { update: terms("fundsReceived"), received: 148_513 })
        ?.phase,
    ).toBe("waitingForEcash");
    expect(
      stored(receive, { update: terms("fundsReceived"), received: 148_514 })
        ?.phase,
    ).toBe("completed");
    expect(
      stored(receive, {
        update: (id) =>
          onchainTransferUpdateFixture(id, {
            status: "fundsReceived",
            fee: 0,
            sendAmount: 1,
          }),
        requestAmount: 100_000,
        received: 1,
      }),
    ).toMatchObject({ phase: "waitingForEcash", anyAmount: false });
  });

  it("validates payout addresses, selects operator's newest config, and builds NUT-18 send requests", () => {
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

    const cfgEvent = (author: Pubkey, cfg: OT.OnchainConfig, sec: number) => {
      const eventId = EventId.make(sec.toString(16).padStart(64, "0"));
      const createdAt = UnixSeconds.make(sec);
      const { content } = OT.onchainConfigDraft(cfg);
      const tags = [["d", OT.ONCHAIN_CONFIG_IDENTIFIER]];
      return new AppDataEvent({
        eventId,
        author,
        identifier: OT.ONCHAIN_CONFIG_IDENTIFIER,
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
    const paused = onchainConfigFixture({ paused: true });
    const stranger = makeIdentity().pubkey;
    expect(
      newestOnchainConfig(
        [
          cfgEvent(operator, config, 1),
          cfgEvent(stranger, onchainConfigFixture({ feeBasisPoints: 0 }), 3),
          cfgEvent(operator, paused, 2),
        ],
        operator,
      ),
    ).toEqual(paused);
    expect(
      newestOnchainConfig([cfgEvent(stranger, config, 1)], operator),
    ).toBeNull();

    const transfer = onchainTransferViewFixture();
    const decoded = decodePaymentRequest(
      onchainSendPaymentRequest(transfer, config.mintUrl, operator),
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
        target: nip19.nprofileEncode({ pubkey: operator, relays: [] }),
      }),
    ]);
  });

  it("applies operator inbox updates by revision, checks trust, and defers unsynced rows", async () => {
    let n = 0;
    const msg = (m: OT.OnchainTransferMessage, from: Pubkey = operator) =>
      new AppMessageReceived({
        messageId: RumorId.make((n += 1).toString(16).padStart(64, "0")),
        from,
        app: OT.onchainTransferChannel.app,
        content: OT.onchainTransferChannel.draft(me, m).content,
        clientId: null,
        sentAt: UnixSeconds.make(NOW),
      });
    const mk = (peer: Pubkey = operator) => {
      const transfers = makeOnchainTransfersRepository(
        makeTestLinkyStore().store,
      );
      const id = createId<"OnchainTransfer">();
      Effect.runSync(
        transfers.insert(
          planOnchainTransfer({
            draft: receive,
            config,
            id,
            nowSec: NOW,
            operator: peer,
            userPaymentRequest: "creqAuser",
          })!.row,
        ),
      );
      return {
        id,
        transfers,
        row: () => Effect.runSync(transfers.byId(id)),
        apply: (e: AppMessageReceived) =>
          applyOnchainTransferAppMessage(e, {
            operator,
            transfers,
            onUpdated: vi.fn(),
          }),
      };
    };
    const rev = (r: { updateJson: string | null } | null) =>
      OT.decodeTransferUpdateColumn(r?.updateJson ?? null)?.revision ?? null;

    const a = mk();
    const seen = onchainTransferUpdateFixture(a.id, {
      revision: 2,
      status: "fundsSeen",
      confirmations: 1,
    });
    const acc = onchainTransferUpdateFixture(a.id, {
      revision: 1,
      depositAddress: REGTEST_ADDRESS,
    });
    await a.apply(msg(seen));
    const snap = a.row();
    await a.apply(msg(acc));
    await a.apply(msg(seen));
    expect(a.row()).toEqual(snap);
    expect(rev(a.row())).toBe(2);
    await a.apply(
      msg(
        onchainTransferUpdateFixture(a.id, {
          revision: 3,
          status: "fundsReceived",
        }),
      ),
    );
    expect(rev(a.row())).toBe(3);

    const stranger = Pubkey.make(makeIdentity().pubkey);
    const b = mk();
    await b.apply(msg(onchainTransferUpdateFixture(b.id), stranger));
    expect(b.row()?.updateJson).toBeNull();
    const c = mk(stranger);
    await c.apply(msg(onchainTransferUpdateFixture(c.id)));
    expect(c.row()?.updateJson).toBeNull();

    const d = mk();
    const noSides = {
      ...d.transfers,
      byId: (tid: OnchainTransferId) =>
        Effect.map(
          d.transfers.byId(tid),
          (s) => s && { ...s, role: null, peerPubkey: null },
        ),
    };
    const upd = msg(
      onchainTransferUpdateFixture(d.id, { depositAddress: REGTEST_ADDRESS }),
    );
    expect(
      await applyOnchainTransferAppMessage(upd, {
        operator,
        transfers: noSides,
      }),
    ).toEqual({ ok: true, forNow: true });
    expect(d.row()?.depositAddress).toBeNull();
    expect(
      await applyOnchainTransferAppMessage(upd, {
        operator,
        transfers: d.transfers,
      }),
    ).toEqual({ ok: true });
    expect(d.row()).toMatchObject({ depositAddress: REGTEST_ADDRESS });
  });

  it("matches on-chain payouts oldest-first and filters history by NUT-18 request id alone", async () => {
    const cid = createId<"OnchainTransfer">();
    const completed = onchainTransferViewFixture({
      id: cid,
      phase: "completed",
      payoutAddress: "bcrt1qshared",
      update: onchainTransferUpdateFixture(cid, {
        status: "completed",
        txid: "settled",
      }),
    });
    const newer = onchainTransferViewFixture({
      phase: "sent",
      payoutAddress: "bcrt1qshared",
      createdAtSec: NOW + 50,
    });
    const older = onchainTransferViewFixture({
      phase: "sent",
      payoutAddress: "bcrt1qshared",
      createdAtSec: NOW,
    });
    const other = onchainTransferViewFixture({
      phase: "sent",
      payoutAddress: "bcrt1qother",
      createdAtSec: NOW,
    });
    const tx = (txid: string): OT.EsploraTransaction => ({
      txid,
      vout: [{ scriptpubkey_address: "bcrt1qshared", value: 100_000 }],
      status: { confirmed: true, block_height: 10, block_time: NOW + 100 },
    });
    const esplora: OT.EsploraClient = {
      addressTransactions: () => Effect.succeed([tx("settled"), tx("first")]),
      addressStats: () => Effect.die("unused"),
      tipHeight: () => Effect.die("unused"),
      transaction: () => Effect.die("unused"),
    };
    expect(
      await Effect.runPromise(
        checkOnchainPayouts(
          [completed, newer, older, other],
          "bcrt1qshared",
          esplora,
        ),
      ),
    ).toEqual([
      { id: older.id, check: { _tag: "found", txid: "first" } },
      { id: newer.id, check: { _tag: "notFound" } },
    ]);

    const item = (
      id: string,
      sec: number,
      requestId: string,
      status: TransactionItem["status"] = "ok",
    ): TransactionItem => ({
      amount: 101_000,
      category: "contacts",
      contactId: "op",
      createdAtSec: sec,
      details: { requestId },
      direction: "out",
      error: null,
      fee: null,
      hiddenReason: null,
      id,
      isReturned: false,
      method: "cashu_chat",
      mint: null,
      note: null,
      pendingLabel: null,
      status,
      unit: "sat",
    });
    const tDone = onchainTransferViewFixture({
      createdAtSec: 10,
      phase: "completed",
    });
    const sameAmt = item("same", 20, "other-req");
    expect(
      withOnchainTransfers([item("pay", 20, tDone.id), sameAmt], [tDone]),
    ).toEqual([
      { kind: "transaction", item: sameAmt },
      { kind: "onchainTransfer", transfer: tDone },
    ]);

    const tReady = onchainTransferViewFixture({
      createdAtSec: 10,
      phase: "readyToSend",
    });
    const pending = item("p", 20, tReady.id, "pending");
    const failed = item("f", 15, tReady.id, "error");
    expect(withOnchainTransfers([pending, failed], [tReady])).toEqual([
      { kind: "transaction", item: pending },
      { kind: "transaction", item: failed },
    ]);
  });
});
