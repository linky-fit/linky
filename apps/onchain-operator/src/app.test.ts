import { createAppOwner, OwnerSecret } from "@evolu/common";
import { createId, type OnchainTransferId } from "@linky-fit/domain";
import * as LSH from "@linky-fit/linkshu";
import * as LS from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import * as Sync from "@linky-fit/linksync";
import * as OT from "@linky-fit/onchain-transfer";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { Effect, Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import * as T from "./domain";
import * as Sv from "./services";
import { nowSeconds } from "./utils/time";
type Tid = OnchainTransferId;
type Req = OT.OnchainTransferRequest;
type Etx = OT.EsploraTransaction;
const M = "http://localhost:3338";
const TPUB =
  "tpubDDfvzhdVV4unsoKt5aE6dcsNsfeWbTgmLZPi8LQDYU2xixrYemMfWJ3BaVneH3u7DBQePdTwhpybaKRU95pi6PMUtLPBJLVQRpzEnjfjZzX";
const A0 = "bcrt1p8wpt9v4frpf3tkn0srd97pksgsxc5hs52lafxwru9kgeephvs7rqjeprhg";
const [D, run, ok, fl] = [
  Schema.decodeUnknownSync,
  Effect.runPromise,
  Result.succeed,
  Result.fail,
];
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const has = (a: unknown, b: object) => expect(a).toMatchObject(b);
const no = (reason: string) => ({ reason });
const hx = (c: string) => c.repeat(32);
const id = () => createId<"OnchainTransfer">();
const pk = () => makeIdentity().pubkey;
const sec = (n: number) => LS.UnixSeconds.make(n);
const addr = (i: number) =>
  OT.deriveDepositAddress({ xpub: TPUB, index: i, network: "regtest" });
const baseP = Result.getOrThrow(
  T.parseProfileForm(
    { ...T.profileForm(null), xpub: TPUB, amounts: "100000, 250000" },
    "regtest",
  ),
);
const P: T.OperatorProfile = {
  ...baseP,
  maxReceiveAmount: 3e5,
  minReceiveAmount: 1e5,
  picture: null,
};
const prOf = (
  u: LS.Pubkey,
  tid: string,
  amount: number | null = 1e5,
  mintUrls = [M],
) =>
  LSH.encodeNostrPaymentRequest({
    amount,
    mintUrls,
    recipientNprofile: LS.encodeNprofile(u, ["ws://localhost:7777"]),
    requestId: LSH.PaymentRequestId.make(tid),
  });
const sReq = (transferId = id()): Req => ({
  v: 1,
  type: "request",
  transferId,
  direction: "send",
  amount: 1e5,
  feeBasisPoints: 100,
  payoutAddress: A0,
});
const rReq = (u: LS.Pubkey, amt: number | null = 1e5, tid = id()): Req => ({
  v: 1,
  type: "request",
  transferId: tid,
  direction: "receive",
  feeBasisPoints: 100,
  refund: { to: "sender" },
  paymentRequest: prOf(u, tid, amt),
  ...(amt === null ? {} : { amount: amt }),
});
const txOf = (
  outs: [string, number][],
  txid = hx("ef"),
  h: number | null = 100,
  vin?: Etx["vin"],
): Etx => ({
  txid,
  vout: outs.map(([scriptpubkey_address, value]) => ({
    scriptpubkey_address,
    value,
  })),
  status:
    h === null ? { confirmed: false } : { confirmed: true, block_height: h },
  ...(vin ? { vin } : {}),
});
const pf = (amount: number) => ({
  id: "00ad268c4d1f5826",
  amount,
  secret: `s-${amount}`,
  C: "02".padEnd(66, "a"),
});
const tok = (a: number) =>
  LSH.encodeToken(
    D(LSH.DecodedToken)({ mint: M, unit: "sat", memo: null, proofs: [pf(a)] }),
  );
const rcpt = (amount: number, operationId = "r-1", mint = M) =>
  D(LSH.ReceiveReceipt)({
    operationId,
    tokenText: tok(amount),
    mint,
    unit: "sat",
    amount,
  });
let seq = 0;
const rid = () => LS.RumorId.make((seq += 1).toString(16).padStart(64, "a"));
const okRec = {
  _tag: "AppMessageReceipt",
  rumorId: hx("00"),
  clientId: "c",
  sentAt: 1_700_000_000,
  recipientCopy: { wrapId: hx("11"), acceptedBy: [], rejectedBy: [] },
};
const job = (ref: string, good: boolean) =>
  good
    ? D(LS.OutboxJobSucceeded)({
        _tag: "OutboxJobSucceeded",
        jobId: "j",
        ref,
        receipt: okRec,
      })
    : new LS.OutboxJobFailed({
        jobId: LS.OutboxJobId.make("j"),
        ref: LS.OutboxRef.make(ref),
        reason: "unexpected-error",
        detail: "",
      });
const testStore = () =>
  Sync.createLinkyStore(
    Sync.makeInMemoryShardDb<Sync.LinkyDbSchema>(Sync.linkyTableColumns),
    createAppOwner(
      OwnerSecret.orThrow(crypto.getRandomValues(new Uint8Array(32))),
    ),
  );
const fakeNostr = () => {
  const inbox: Sv.InboxHandler[] = [];
  const outbox: { pfx: string; h: Sv.OutboxResultHandler }[] = [];
  const tokens: {
    to: LS.Pubkey;
    token: string;
    ref: string;
    relays: readonly LS.RelayUrl[];
  }[] = [];
  const notices: LS.Pubkey[] = [];
  let n = 0;
  const enq = (ref: string) =>
    new LS.EnqueueReceipt({
      jobId: LS.OutboxJobId.make(`j-${(n += 1)}`),
      ref: LS.OutboxRef.make(ref),
      rumorId: LS.RumorId.make(n.toString(16).padStart(64, "0")),
      clientId: LS.ClientId.make(`c-${n}`),
      sentAt: sec(1_700_000_000 + n),
    });
  const nostr: Sv.TransferNostr = {
    nprofile: "nprofile1test",
    sendToken: async (to, token, ref, relays = []) => (
      tokens.push({ to, token, ref, relays }),
      enq(ref)
    ),
    sendAppMessage: async (_d, ref) => enq(ref),
    sendPaymentNotice: async (to) => void notices.push(to),
    onInboxEvent: (h) => (inbox.push(h), () => {}),
    onOutboxResult: (pfx, h) => (outbox.push({ pfx, h }), () => {}),
  };
  const deliver = async (ev: Parameters<Sv.InboxHandler>[0]) => {
    for (const h of inbox) await h(ev, "live");
  };
  const hdr = (from: LS.Pubkey, s: number) => ({
    messageId: rid(),
    from,
    clientId: null,
    sentAt: sec(s),
  });
  const send = (from: LS.Pubkey, m: OT.OnchainTransferMessage) => {
    const { app, content } = OT.onchainTransferChannel.draft(pk(), m);
    return deliver(
      new LS.AppMessageReceived({ ...hdr(from, 1_700_000_100), app, content }),
    );
  };
  const chat = (from: LS.Pubkey, text: string) =>
    deliver(
      new LS.ChatMessageReceived({
        ...hdr(from, 1_700_000_200),
        body: new LS.TextBody({ text }),
        replyTo: null,
        root: null,
        editOf: null,
      }),
    );
  const settle = async (res: LS.OutboxJobSucceeded | LS.OutboxJobFailed) => {
    for (const { pfx, h } of outbox) if (res.ref.startsWith(pfx)) await h(res);
  };
  return { nostr, tokens, notices, send, chat, settle };
};
type RecAns = (
  t: string,
) => Result.Result<LSH.ReceiveReceipt, LSH.ReceiveError>;
const fakeWallet = (pfx = "send") => {
  const [forgotten, returned]: [string[], string[]] = [[], []];
  const sent: { amount: number; forRequest: boolean }[] = [];
  const state: { tb: Sv.TakeBackOutcome; ans: RecAns } = {
    tb: "returned",
    ans: (t) => ok(rcpt(t.length)),
  };
  const wallet: Sv.TransferWallet = {
    receive: async (t) => state.ans(t),
    send: async (_m, amount, forRequest) => {
      sent.push({ amount, forRequest });
      const raw = {
        operationId: `${pfx}-${sent.length}`,
        tokenText: tok(amount),
        proofs: [pf(amount)],
        mint: M,
        unit: "sat",
        amount,
        lockTo: null,
        changeAmount: 0,
        feePaid: 0,
      };
      return ok(D(LSH.SendReceipt)(raw));
    },
    forgetSend: async (s) => void forgotten.push(s),
    takeBack: async (s) => (returned.push(s), state.tb),
  };
  return { wallet, sent, forgotten, returned, state };
};
const setup = (store = testStore(), w = fakeWallet()) => {
  const [repo, n, kv] = [
    Sync.makeOnchainTransfersRepository(store),
    fakeNostr(),
    new Map<string, string>(),
  ];
  const al: T.WatcherAlert["_tag"][] = [];
  const es = {
    tip: 100,
    off: false,
    byAddr: new Map<string, Etx[]>(),
    byTx: new Map<string, Etx>(),
  };
  const failE = (url: string, status?: number) =>
    Effect.fail(
      new OT.EsploraError({ url, message: "e", ...(status ? { status } : {}) }),
    );
  const esplora: OT.EsploraClient = {
    addressTransactions: (a) =>
      es.off ? failE(a) : Effect.succeed(es.byAddr.get(a) ?? []),
    addressStats: (a) => failE(a),
    tipHeight: () => Effect.sync(() => es.tip),
    transaction: (x) => {
      const tx = es.byTx.get(x);
      return tx ? Effect.succeed(tx) : failE(x, 404);
    },
  };
  const t = Sv.createTransfers({
    transfers: repo,
    transferMessages: Sync.makeOnchainTransferMessagesRepository(store),
    nostr: n.nostr,
    wallet: w.wallet,
    esplora,
    config: { mintUrl: M, network: "regtest" },
    loadProfile: async () => P,
    alertWatchers: async (a) => void al.push(a._tag),
    earlyKv: {
      getItem: (k) => kv.get(k) ?? null,
      setItem: (k, v) => void kv.set(k, v),
    },
    whenHydrated: () => Promise.resolve(),
  });
  const u = pk();
  const send = (m: OT.OnchainTransferMessage, from = u) => n.send(from, m);
  const chat = (tid: string, amt: number, mint = M) =>
    n.chat(
      u,
      JSON.stringify({ id: tid, mint, unit: "sat", proofs: [pf(amt)] }),
    );
  const get = async (tid: Tid) => {
    const x = await run(Sv.readTransfer(repo, tid));
    if (!x) throw new Error("missing");
    return x;
  };
  const st = async (tid: Tid) => (await get(tid)).update?.status;
  const dep = async (tid: Tid) => (await get(tid)).depositAddress ?? "";
  return { t, store, repo, n, w, es, u, send, chat, get, st, dep, al };
};
describe("onchain-operator", () => {
  it("enforces domain rules (requests, addresses, progress, refunds, ecash)", async () => {
    const [U, tid] = [pk(), id()];
    const [S, R] = [sReq(tid), rReq(U, 1e5, tid)];
    const deny = (q: Req, ov?: Partial<T.OperatorProfile>) =>
      T.requestDenyReason(q, { ...P, ...ov }, "regtest", M);
    const net = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
    const f = { sendFeeBasisPoints: 200, receiveFeeBasisPoints: 50 };
    const rA = (a: number) => ({
      ...R,
      amount: a,
      paymentRequest: prOf(U, tid, a),
    });
    const rP = (paymentRequest: string) => ({ ...R, paymentRequest });
    const bad: [Req, RegExp, Partial<T.OperatorProfile>?][] = [
      [{ ...S, amount: 123_456 }, /offered amounts/u],
      [S, /1.5 %/u, { sendFeeBasisPoints: 150 }],
      [{ ...R, feeBasisPoints: 100 }, /0.5 %/u, f],
      [{ ...S, feeBasisPoints: 50 }, /2 %/u, f],
      [rA(300_001), /300000 sat/u],
      [{ ...S, payoutAddress: net }, /payout address/u],
      [{ ...R, refund: { to: "address", address: net } }, /refund address/u],
      [rP("creqAnonsense"), /decode/u],
      [rP(prOf(U, id())), /name this transfer/u],
      [rP(prOf(U, tid, 99_000)), /100000 sat/u],
      [rP(prOf(U, tid, 1e5, ["https://x.test"])), /payable at/u],
    ];
    for (const [q, re, ov] of bad) expect(deny(q, ov)).toMatch(re);
    const good: [Req, Partial<T.OperatorProfile>?][] = [
      [{ ...S, feeBasisPoints: 200 }, f],
      [{ ...R, feeBasisPoints: 50 }, f],
      [{ ...R, feeBasisPoints: 200 }, f],
      [rA(123_456)],
      [rP(prOf(U, tid, 1e5, [`${M}/`]))],
    ];
    for (const [q, ov] of good) eq(deny(q, ov), null);
    const base = setup();
    await base.send(rReq(U, 1e5, tid), U);
    const t0 = await base.get(tid);
    const u0 = t0.update;
    if (!u0) throw new Error("no update");
    const mkT = (ov?: Partial<T.OperatorTransfer>): T.OperatorTransfer => ({
      ...t0,
      depositAddress: A0,
      addressIndex: 0,
      update: null,
      ...ov,
    });
    const mkU = (ov?: Partial<OT.OnchainTransferUpdate>) => ({ ...u0, ...ov });
    const at = (i: number) => `a-${i}`;
    const espOf = (
      fn: (a: string) => Effect.Effect<Etx[], OT.EsploraError>,
    ) => ({ addressTransactions: fn });
    const offEsp = espOf(() =>
      Effect.fail(new OT.EsploraError({ url: "", message: "off" })),
    );
    const fullEsp = espOf(() => Effect.succeed([txOf([])]));
    await expect(
      run(T.firstUnusedAddressIndex(0, at, offEsp)),
    ).rejects.toThrow();
    eq(await run(T.firstUnusedAddressIndex(0, at, fullEsp)), null);
    const used = (ix: number[]) =>
      espOf((a) => Effect.succeed(ix.map(at).includes(a) ? [txOf([])] : []));
    const rAt = (i: number, ov?: Partial<T.OperatorTransfer>) =>
      mkT({
        id: id(),
        depositAddress: at(i),
        addressIndex: i,
        update: mkU({ status: "cancelled" }),
        ...ov,
      });
    const ixFor = (ts: T.OperatorTransfer[], u: number[]) =>
      run(T.depositAddressIndexFor(U, ts, at, used(u)));
    eq(await ixFor([rAt(0), rAt(1, { user: pk() })], [0]), 2);
    eq(await ixFor([rAt(0, { depositAddress: "old" })], []), 1);
    eq(T.nextUpdate(mkT(), "completed"), null);
    const fr = mkT({ update: mkU({ status: "fundsReceived" }) });
    eq(T.nextUpdate(fr, "cancelled"), null);
    const txid = hx("cd");
    const d0 = (confirmations: number, receivedSat = 101_000) => ({
      receivedSat,
      confirmations,
      txids: [txid],
    });
    const sh = T.depositProgress(mkT({ update: mkU() }), d0(2, 50_000));
    eq(sh?.status, "fundsSeen");
    const seenT = mkT({ update: mkU({ status: "fundsSeen", txid, ...sh }) });
    eq(T.depositProgress(seenT, d0(6, 50_000)), null);
    const lim = { minReceiveAmount: 1e5, maxReceiveAmount: 3e5 };
    const any = mkT({ userPaymentRequest: prOf(U, tid, null), update: mkU() });
    const pAny = T.depositProgress(any, d0(2, 4e5), lim);
    has(pAny, { status: "fundsReceived", fee: 3_000, sendAmount: 303_000 });
    eq(T.depositProgress(any, d0(2, 100_999), lim)?.status, "fundsSeen");
    const pv = (a: string | null) => ({
      prevout: a ? { scriptpubkey_address: a } : null,
    });
    const depTx = txOf([[A0, 50_000]], hx("01"), 100, [
      pv("bcrt1qs"),
      pv("bcrt1qs"),
      pv(null),
    ]);
    const rTx = txOf([
      ["bcrt1qs", 49_000],
      ["bcrt1qr", 48_000],
    ]);
    const oth = txOf([["bcrt1qe", 1]], hx("02"), 100, [pv("bcrt1qr")]);
    eq(T.refundPaid(mkT(), rTx, [depTx, oth]), 49_000);
    eq(T.isTransferEcash({ mint: `${M}/`, unit: "sat" }, M), true);
    eq(T.isTransferEcash({ mint: M, unit: "usd" }, M), false);
    const refT = mkT({
      id: id(),
      update: mkU({ status: "refunded", refundTxid: txid }),
    });
    eq(T.isTxidOfAnotherTransfer([refT], tid, txid), true);
  });
  it("handles transfer lifecycle, watcher, ecash-in, payouts & multi-device in-flight", async () => {
    const c = setup();
    const [rr, sr] = [rReq(c.u), sReq()];
    const [ri, si] = [rr.transferId, sr.transferId];
    await c.send(rr);
    await c.send(rr);
    const gR = await c.get(ri);
    has(gR, {
      addressIndex: 0,
      depositAddress: addr(0),
      update: { revision: 1, status: "accepted" },
    });
    await c.send(sr);
    await c.send({ ...sr, amount: 25e4 }, pk());
    const pr = (await c.get(si)).operatorPaymentRequest ?? "";
    has(LSH.decodePaymentRequest(pr), { amount: 101_000, id: si, mints: [M] });
    const can = (transferId: Tid) => ({
      v: 1 as const,
      type: "cancel" as const,
      transferId,
    });
    await c.send(can(si), pk());
    eq(await c.st(si), "accepted");
    await c.send(can(si));
    eq(await c.st(si), "cancelled");
    const [a0, b] = [await c.dep(ri), hx("bb")];
    c.es.byAddr.set(a0, [txOf([[a0, 101_000]], b, null)]);
    await c.t.checkDeposits();
    await c.send(can(ri));
    await c.send(can(ri));
    eq(c.al, ["cancelledAfterFunds"]);
    c.es.byAddr.set(a0, [txOf([[a0, 101_000]], b, 100)]);
    c.es.tip = 101;
    await c.t.checkDeposits();
    eq(await c.st(ri), "fundsReceived");
    eq(c.al, ["cancelledAfterFunds", "ecashDue"]);
    c.es.byAddr.set(addr(1), [txOf([[addr(1), 1_000]], hx("aa"), 50)]);
    const [any, off, sh1, sh2] = [
      rReq(c.u, null),
      rReq(c.u),
      rReq(c.u),
      rReq(c.u),
    ];
    const [ai, oi, i1, i2] = [
      any.transferId,
      off.transferId,
      sh1.transferId,
      sh2.transferId,
    ];
    await c.send(any);
    has(await c.get(ai), { addressIndex: 2, depositAddress: addr(2) });
    c.es.byAddr.set(addr(2), [txOf([[addr(2), 15e4]], b, 99)]);
    await c.t.checkDeposits();
    eq(await c.t.sendEcash(ai), null);
    eq(c.w.sent, [{ amount: 148_514, forRequest: true }]);
    c.es.off = true;
    await c.send(off);
    eq(await c.t.accept(oi), no("addressUnchecked"));
    c.es.off = false;
    await c.send(sh1);
    await c.send(sh2);
    const sa = await c.dep(i1);
    await run(c.repo.update(i2, { depositAddress: sa, addressIndex: 3 }));
    c.es.byAddr.set(sa, [txOf([[sa, 1e5]], b, 99)]);
    await c.t.checkDeposits();
    eq(await c.st(i1), "accepted");
    let op = 0;
    const setAmt = (n: number, mint = M) => {
      c.w.state.ans = () => ok(rcpt(n, `r-${(op += 1)}`, mint));
    };
    const [s1, s2, s3] = [sReq(), sReq(), sReq()];
    const [j1, j2, j3] = [s1.transferId, s2.transferId, s3.transferId];
    await c.send(s1);
    setAmt(1e5);
    await c.chat(j1, 1e5);
    eq(c.t.earlyEcash(j1), 1e5);
    setAmt(1_000);
    await c.chat(j1, 1_000);
    eq(await c.st(j1), "fundsReceived");
    setAmt(101_000);
    await c.chat(j2, 101_000);
    await c.send(s2);
    eq(await c.st(j2), "fundsReceived");
    await c.send(s3);
    const known = new LSH.TokenAlreadyKnown({
      operationId: LSH.OperationId.make("r-1"),
    });
    c.w.state.ans = () => fl(known);
    await c.chat(j3, 101_000);
    setAmt(101_000, "https://own.mint");
    await c.chat(j3, 101_000, "https://own.mint");
    eq(await c.st(j3), "accepted");
    const def = new LSH.ReceiveDeferred({
      mint: LSH.MintUrl.make(M),
      operationId: LSH.OperationId.make("r-9"),
      amount: LSH.Amount.make(101_000),
    });
    c.w.state.ans = () => fl(def);
    await expect(c.chat(j3, 101_000)).rejects.toBeInstanceOf(
      LSH.ReceiveDeferred,
    );
    const [short, paid] = [hx("cc"), hx("dd")];
    c.es.byTx.set(short, txOf([[A0, 99_000]], short));
    c.es.byTx.set(paid, txOf([[A0, 1e5]], paid));
    const cp = c.t.confirmPayout;
    eq(await cp(j1, "nope"), no("invalidTxid"));
    eq(await cp(j1, hx("ee")), no("txUnavailable"));
    eq(await cp(j1, short), { reason: "txShort", paid: 99_000 });
    eq(await cp(j1, paid.toUpperCase()), null);
    eq(await cp(j2, paid), no("txidReused"));
    eq(await c.t.refundEcash(j2), null);
    eq(await cp(j2, paid), no("inFlight"));
    const inFlight = async () => {
      const x = setup();
      const r = rReq(x.u);
      await x.send(r);
      const a = await x.dep(r.transferId);
      x.es.byAddr.set(a, [txOf([[a, 101_000]], b, 99)]);
      await x.t.checkDeposits();
      eq(await x.t.sendEcash(r.transferId), null);
      return { ...x, id: r.transferId, ref: x.n.tokens[0]?.ref ?? "" };
    };
    const x1 = await inFlight();
    const [sent] = x1.n.tokens;
    eq(sent?.relays, [LS.RelayUrl.make("ws://localhost:7777")]);
    const payl = LSH.decodePaymentRequestPayload(sent?.token ?? "");
    has(payl, { requestId: x1.id, amount: 1e5 });
    const d2 = setup(x1.store);
    eq(await d2.t.sendEcash(x1.id), no("inFlight"));
    d2.es.byTx.set(hx("ff"), txOf([["bcrt1qs", 1]], hx("ff")));
    eq(await d2.t.confirmRefund(x1.id, hx("ff")), no("inFlight"));
    eq(await d2.t.closeByHand(x1.id, "completed"), no("inFlight"));
    await x1.n.settle(job(x1.ref, true));
    eq(x1.w.forgotten, ["send-1"]);
    eq(await x1.st(x1.id), "completed");
    eq(x1.n.notices, [x1.u]);
    const g1 = await inFlight();
    const g2 = setup(g1.store, fakeWallet("other"));
    eq(await g2.t.takeBackEcash(g1.id), null);
    eq(g2.w.returned, ["send-1"]);
    eq(await g2.t.sendEcash(g1.id), null);
    await g1.n.settle(job(g1.ref, true));
    eq(await g1.st(g1.id), "fundsReceived");
    await g2.n.settle(job(g2.n.tokens[0]?.ref ?? "", true));
    eq(await g1.st(g1.id), "completed");
    const cl = await inFlight();
    cl.w.state.tb = "claimed";
    eq(await cl.t.takeBackEcash(cl.id), null);
    eq(await cl.st(cl.id), "completed");
    const fl2 = await inFlight();
    const fj = job(fl2.ref, false);
    fl2.w.state.tb = "mintUnreachable";
    await expect(fl2.n.settle(fj)).rejects.toThrow();
    fl2.w.state.tb = "returned";
    await fl2.n.settle(fj);
    eq((await fl2.get(fl2.id)).ecashSendId, null);
  });
  it("melts Lightning, takes back failed Cashu, rejects bad Blossom uploads", async () => {
    const [mint, qid] = [LSH.MintUrl.make(M), LSH.QuoteId.make("q-1")];
    const inv = LSH.Bolt11Invoice.make("lnbcrt1000n1fake");
    const fresh: T.LightningTarget = {
      kind: "invoice",
      invoice: inv,
      amountSats: 100,
      expiresAtSec: nowSeconds() + 600,
    };
    const quote = {
      quoteId: qid,
      mint,
      amount: 100,
      feeReserve: 2,
      expiresAt: null,
    };
    const cost = D(LSH.MeltCost)({ quote, inputFee: 1, maxTotal: 103 });
    const mr = D(LSH.MeltReceipt)({
      mint,
      quoteId: qid,
      paidAmount: 100,
      feeReserve: 2,
      feePaid: 1,
      changeAmount: 1,
      serviceFee: 1,
    });
    const paid: LSH.Bolt11Invoice[] = [];
    const ln = Sv.createLightningPayments({
      priceMelt: async () => ok(cost),
      melt: async (_c, i) => (paid.push(i), ok(mr)),
      resumeMelts: async () => [],
    });
    const f = (sats: number) => ({ mint, sats });
    const exp = { ...fresh, expiresAtSec: nowSeconds() - 1 };
    eq(await ln.quote(exp, f(500), 100), fl(no("invoiceExpired")));
    const low = { reason: "insufficientFunds", needed: 103, available: 102 };
    eq(await ln.quote(fresh, f(102), 100), fl(low));
    const q = Result.getOrThrow(await ln.quote(fresh, f(500), 100));
    eq(await ln.pay(q), ok({ status: "paid", receipt: mr }));
    eq(paid, [inv]);
    const [n, w] = [fakeNostr(), fakeWallet()];
    const sends = Sv.createCashuSends(
      w.wallet,
      n.nostr,
      async () => new Response("{}"),
    );
    await sends.send({ pubkey: pk(), relays: [] }, f(1_000), 210);
    await n.settle(job(n.tokens[0]?.ref ?? "", false));
    eq(w.returned, ["send-1"]);
    const img = { bytes: new Uint8Array([1, 2, 3]), type: "image/webp" };
    const [h, { secretKey: sk }] = [
      bytesToHex(sha256(img.bytes)),
      makeIdentity(),
    ];
    const up = (b: Record<string, string>) =>
      Sv.uploadToBlossom(img, sk, "https://b.test", () =>
        Promise.resolve(Response.json(b)),
      );
    await expect(
      up({ sha256: "00", url: "https://b.test/00" }),
    ).rejects.toThrow("another blob");
    await expect(
      up({ sha256: h, url: `http://b.test/${h}` }),
    ).rejects.toThrow();
  });
});
