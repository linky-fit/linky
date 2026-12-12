import { createId } from "@linky-fit/domain";
import * as L from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { HDKey } from "@scure/bip32";
import { Effect, Option } from "effect";
import * as O from ".";

// BIP86 vectors: "abandon ... about", m/86'/0'/0'.
const XPUB =
  "xpub6BgBgsespWvERF3LHQu6CnqdvfEvtMcQjYrcRzx53QJjSxarj2afYWcLteoGVky7D3UKDP9QyrLprQ3VCECoY49yfdDEHGCtMMj92pReUsQ";
const TPUB =
  "tpubDC3pD7UZXnsgh3EBjbtBQiB1FnLask7UHBSunZ1DPK4dCFFZoFRkgxHB8gt42FvLzx1DpxfHWxAsYaY6b643RVcGjDxXxns7wKKYnnfEcbB";
const XPRV =
  "xprv9s21ZrQH143K3GJpoapnV8SFfukcVBSfeCficPSGfubmSFDxo1kuHnLisriDvSnRRuL2Qrg5ggqHKNVpxR86QEC8w35uxmGoggxtQTPvfUu";
const P2TR = "bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr";
const P2PKH = "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa";
const tid = createId<"OnchainTransfer">();
const txid = "a".repeat(64);
const HEX = "ab".repeat(32);
const AT = L.UnixSeconds.make(17e8);
const user = makeIdentity();
const op = makeIdentity();
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const cfg: O.OnchainConfig = {
  v: 1,
  feeBasisPoints: 100,
  paused: false,
  description: "24h",
  amounts: O.DEFAULT_TRANSFER_AMOUNTS,
  maxReceiveAmount: O.DEFAULT_MAX_RECEIVE_AMOUNT,
  mintUrl: "https://cashu.cz",
  network: "mainnet",
  explorerUrl: "https://mempool.space",
};
const upd = (
  o: Partial<O.OnchainTransferUpdate> = {},
): O.OnchainTransferUpdate => ({
  v: 1,
  type: "update",
  transferId: tid,
  revision: 1,
  status: "accepted",
  fee: 1_000,
  sendAmount: 101_000,
  ...o,
});
const dec = (content: string) =>
  O.onchainTransferChannel.decode(
    new L.AppMessageReceived({
      messageId: L.RumorId.make(HEX),
      from: user.pubkey,
      app: O.onchainTransferChannel.app,
      content,
      clientId: null,
      sentAt: AT,
    }),
  );
const cfgEv = (content: string) => {
  const id = L.EventId.make(HEX);
  const tags = [["d", O.ONCHAIN_CONFIG_IDENTIFIER]];
  return new L.AppDataEvent({
    eventId: id,
    author: op.pubkey,
    identifier: O.ONCHAIN_CONFIG_IDENTIFIER,
    tags,
    content,
    createdAt: AT,
    event: new L.SignedPlainEvent({
      id,
      pubkey: op.pubkey,
      created_at: AT,
      kind: 30078,
      tags,
      content,
      sig: "cd".repeat(64),
    }),
  });
};
const ADDR = "bcrt1pdeposit";
const OTHER = "bcrt1pother";
const tx = (id: string, vs: number[], h = 0, t = 0): O.EsploraTransaction => ({
  txid: id,
  vout: vs.map((v) =>
    v < 0
      ? { value: -v }
      : { scriptpubkey_address: v ? ADDR : OTHER, value: v || 9e4 },
  ),
  status: h
    ? { confirmed: true, block_height: h, ...(t ? { block_time: t } : {}) }
    : { confirmed: false },
});
const find = (ts: O.EsploraTransaction[], c = new Set<string>()) =>
  O.findPayout({
    transactions: ts,
    payoutAddress: ADDR,
    amount: 5e5,
    notBeforeSec: 1e3,
    claimedTxids: c,
  });
type Dir = O.OnchainTransferDirection;
type St = O.OperatorTransferStatus | null;
const ckDt = (received: number, w?: [number, number, number]) =>
  eq(
    O.depositTerms({
      received,
      feeBasisPoints: 100,
      minReceiveAmount: 1e5,
      maxReceiveAmount: 3e5,
    }),
    w ? { amount: w[0], fee: w[1], sendAmount: w[2] } : null,
  );
const ph = (direction: Dir, s: St, c = 0, st = 0) =>
  O.onchainTransferPhase({
    direction,
    update: s ? upd({ status: s }) : null,
    userCancelledAtSec: c || null,
    sentAtSec: st || null,
    requestPaid: false,
    payoutTxid: null,
  });

it("BIP86 derivation, xpub/descriptor parsing, address validation/canonicalization", () => {
  const dep = (xpub: string, network: O.BitcoinNetwork, index = 0) =>
    O.deriveDepositAddress({ xpub, index, network });
  eq(dep(XPUB, "mainnet", 0), P2TR);
  const rx1 = "bc1p4qhjn9zdvkux4e44uhx8tc55attvtyu358kutcqkudyccelu0was9fqzwh";
  const ch0 = "bc1p3qkhfews2uk44qtvauqyr2ttdsw7svhkl9nkm9s9c3x4ax5h60wqwruhk7";
  eq(dep(XPUB, "mainnet", 1), rx1);
  const acc = O.deriveAccountAddress;
  eq(acc({ xpub: XPUB, chain: 1, index: 0, network: "mainnet" }), ch0);
  const t = dep(TPUB, "testnet");
  const r = dep(TPUB, "regtest");
  expect(t).toMatch(/^tb1p/);
  expect(r).toMatch(/^bcrt1p/);
  eq(O.isValidBitcoinAddress(t, "signet"), true);
  expect(() => dep(TPUB, "mainnet")).toThrow();
  expect(() => dep(XPUB, "regtest")).toThrow();
  const root = HDKey.fromExtendedKey(XPRV);
  const d = (p: string, k: string, s = "/<0;1>/*") =>
    `tr([73c5da0a/${p}]${k}${s})`;
  const px = O.parseDepositXpub;
  for (const n of ["testnet", "signet", "regtest"] as const)
    eq(px(TPUB, n), TPUB);
  eq(px(` ${XPUB}\n`, "mainnet"), XPUB);
  eq(px(`${d("86'/0'/0'", XPUB)}#abcd1234`, "mainnet"), XPUB);
  eq(px(d("86h/0h/0h", XPUB, "/0/*"), "mainnet"), XPUB);
  eq(px(`tr(${XPUB})`, "mainnet"), XPUB);
  eq(px(d("86'/1'/0'", TPUB), "regtest"), TPUB);
  for (const b of [
    `wpkh([73c5da0a/84'/0'/0']${XPUB}/<0;1>/*)`,
    d("86'/1'/0'", XPUB),
    XPRV,
    root.publicExtendedKey,
    root.derive("m/86'/0'/0'").privateExtendedKey,
    `${XPUB.slice(0, -1)}R`,
    "",
  ])
    eq(px(b, "mainnet"), null);
  const ok = O.isValidBitcoinAddress;
  const reg = "bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080";
  for (const a of [
    P2PKH,
    "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy",
    "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
    P2TR,
  ]) {
    eq(ok(a, "mainnet"), true);
    eq(ok(a, "testnet") || ok(a, "regtest"), false);
  }
  for (const a of [
    reg,
    r,
    "mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn",
    "2MzQwSSnBHWHqSAqtTVQ6v47XtaisrJa1Vc",
  ])
    eq(ok(a, "regtest"), true);
  eq(ok("tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx", "regtest"), false);
  eq(ok(reg, "testnet") || ok(reg, "mainnet"), false);
  eq(ok("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5", "mainnet"), false);
  eq(ok("bc1zw508d6qejxtdg4y5r3zarvaryvaxxpcs", "mainnet"), false);
  const can = O.canonicalBitcoinAddress;
  eq(can(P2TR.toUpperCase(), "mainnet"), P2TR);
  eq(can(reg.toUpperCase(), "regtest"), reg);
  eq(can(P2PKH, "mainnet"), P2PKH);
  eq(can(P2PKH.toLowerCase(), "mainnet"), null);
  eq(can(P2TR, "testnet"), null);
});

it("paysAddress, depositStatus, EsploraError, and findPayout", async () => {
  eq(O.paysAddress(tx("a", [1_000, 0, -7, 500]), ADDR), 1_500);
  eq(O.paysAddress(tx("b", [0]), ADDR), 0);
  const ds = (ts: O.EsploraTransaction[]) =>
    O.depositStatus({ address: ADDR, transactions: ts, tipHeight: 105 });
  const t1 = tx("a", [6e4], 100);
  const r1 = ds([t1, tx("b", [4e4], 104), tx("c", [0], 90)]);
  eq([r1.receivedSat, r1.confirmations, r1.txids.join()], [1e5, 2, "a,b"]);
  const r2 = ds([t1, tx("b", [4e4])]);
  eq([r2.receivedSat, r2.confirmations, r2.txids.join()], [1e5, 0, "a,b"]);
  const text = async () => "tip";
  const fetch: O.EsploraFetch = async () => ({ ok: true, status: 200, text });
  const cli = O.makeEsploraClient({ baseUrl: "http://x", fetch });
  const err = await Effect.runPromise(Effect.flip(cli.tipHeight()));
  eq([err._tag, err.status], ["EsploraError", undefined]);
  const m0 = tx("mempool", [5e5, 0]);
  eq(find([m0]), "mempool");
  eq(find([tx("mined", [6e5, 0], 100, 1_200)]), "mined");
  eq(find([tx("short", [499_999, 0])]), null);
  eq(find([tx("earlier", [5e5, 0], 100, 999)]), null);
  const txs = [
    m0,
    tx("newer", [5e5, 0], 100, 1_500),
    tx("older", [5e5, 0], 100, 1_100),
  ];
  eq(find(txs), "older");
  eq(find(txs, new Set(["older"])), "newer");
  eq(find(txs, new Set(["older", "newer"])), "mempool");
});

it("fees, depositTerms, config round-trip, and version check", () => {
  const sf = O.serviceFee;
  const wf = O.amountWithServiceFee;
  const fs = O.amountFromSent;
  eq([sf(1e5, 100), wf(1e5, 100), sf(123, 1)], [1_000, 101_000, 1]);
  eq([sf(250_001, 150), wf(250_001, 150)], [3_751, 253_752]);
  eq([fs(101_000, 100), fs(15e4, 100), wf(148_514, 100)], [1e5, 148_514, 15e4]);
  eq([fs(102, 100), fs(5e5, 0), fs(0, 100)], [100, 5e5, 0]);
  expect(wf(148_515, 100)).toBeGreaterThan(15e4);
  ckDt(100_999);
  ckDt(101_000, [1e5, 1_000, 101_000]);
  ckDt(15e4, [148_514, 1_486, 15e4]);
  ckDt(150_001, [148_515, 1_486, 150_001]);
  ckDt(303_000, [3e5, 3_000, 303_000]);
  ckDt(4e5, [3e5, 3_000, 303_000]);
  const draft = O.onchainConfigDraft(cfg);
  eq([draft.identifier, draft.tags], ["linky.onchain-transfer:config", []]);
  const rt = (c: O.OnchainConfig) =>
    Option.getOrNull(
      O.decodeOnchainConfig(cfgEv(O.onchainConfigDraft(c).content)),
    );
  eq(rt(cfg), cfg);
  const two: O.OnchainConfig = {
    ...cfg,
    feeBasisPoints: 150,
    sendFeeBasisPoints: 150,
    receiveFeeBasisPoints: 50,
  };
  const fb = O.serviceFeeBasisPoints;
  eq([fb(two, "send"), fb(two, "receive"), fb(cfg, "receive")], [150, 50, 100]);
  eq(rt(two), two);
  const min: O.OnchainConfig = { ...cfg, minClientVersion: "26.10.7" };
  const sup = O.isClientVersionSupported;
  eq(sup(cfg, "0.0.0"), true);
  for (const v of ["26.10.7", "26.10.12", "26.11.1", "27.1.1"])
    eq(sup(min, v), true);
  for (const v of ["26.10.6", "26.9.20", "test"]) eq(sup(min, v), false);
});

it("status moves, messages, revisions, update column, and phases", () => {
  const mv = O.canOperatorMove;
  eq(mv(null, "accepted"), true);
  eq(mv("fundsSeen", "refunded"), true);
  eq(mv("fundsReceived", "completed"), true);
  eq(mv(null, "fundsSeen"), false);
  eq(mv("fundsReceived", "cancelled"), false);
  const req: O.OnchainTransferRequest = {
    v: 1,
    type: "request",
    transferId: tid,
    direction: "send",
    amount: 1e5,
    feeBasisPoints: 100,
    payoutAddress: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
  };
  const rxReq: O.OnchainTransferRequest = {
    v: 1,
    type: "request",
    transferId: tid,
    direction: "receive",
    amount: 25e4,
    feeBasisPoints: 100,
    refund: { to: "address", address: "bc1qtest" },
    paymentRequest: "creqA1234",
  };
  const full = upd({
    status: "refunded",
    depositAddress: "b".repeat(100),
    txid,
    confirmations: 1e6,
    receivedAmount: 21e14,
    refundTxid: txid,
  });
  const seen: O.OnchainTransferUpdate = {
    ...full,
    status: "fundsSeen",
    paymentRequest: "creqA5678",
    reason: "Paid late",
  };
  const rt = (m: O.OnchainTransferMessage) =>
    dec(O.onchainTransferChannel.draft(op.pubkey, m).content);
  for (const m of [req, rxReq, seen]) eq(rt(m), Option.some(m));
  eq(dec(JSON.stringify({ ...req, v: 2 })), Option.none());
  eq(dec(JSON.stringify({ ...req, feeBasisPoints: 10_001 })), Option.none());
  eq(dec(JSON.stringify({ ...upd(), futureField: 1 })), Option.some(upd()));
  const cur = upd({ revision: 2, status: "fundsReceived" });
  eq(O.newerTransferUpdate(cur, upd({ revision: 2 })), cur);
  eq(O.newerTransferUpdate(cur, upd({ revision: 1 })), cur);
  const enc = O.encodeTransferUpdateColumn;
  const dc = O.decodeTransferUpdateColumn;
  const col = enc(upd({ paymentRequest: "creqA5678", txid }));
  expect(col).not.toContain("creqA5678");
  eq(dc(col), upd({ txid }));
  const trim = enc({ ...full, reason: '"'.repeat(500) });
  expect(trim.length).toBeLessThanOrEqual(1000);
  expect(dc(trim)).toMatchObject({
    ...full,
    reason: expect.stringMatching(/^"+$/),
  });
  eq(ph("send", null, 1), "cancelled");
  eq(ph("send", null, 1, 1), "sent");
  eq(ph("send", "accepted", 1), "cancelled");
  eq(ph("send", "accepted", 1, 1), "sent");
  eq(ph("send", "fundsReceived", 1), "sent");
  eq(ph("receive", "completed"), "waitingForEcash");
  eq(ph("receive", null, 1), "cancelled");
  eq(ph("receive", "accepted", 1), "cancelled");
  eq(ph("receive", "fundsSeen", 1), "depositSeen");
  eq(ph("receive", "fundsReceived", 1), "waitingForEcash");
  const yes = ["waitingForDetails", "readyToSend", "awaitingDeposit"] as const;
  const n1 = ["sent", "depositSeen", "depositConfirming"] as const;
  const n2 = ["shortDeposit", "waitingForEcash", "completed"] as const;
  const n3 = ["denied", "cancelled", "refunded"] as const;
  for (const p of yes) eq(O.canUserCancel(p), true);
  for (const p of [...n1, ...n2, ...n3]) eq(O.canUserCancel(p), false);
});
