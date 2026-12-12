import { createAppOwner, OwnerSecret } from "@evolu/common";
import { createId, createIdFromString } from "@linky-fit/domain";
import * as LS from "@linky-fit/linkshu";
import * as LN from "@linky-fit/linkstr";
import * as LT from "@linky-fit/linkstr/testing";
import * as SY from "@linky-fit/linksync";
import * as EV from "@linky-fit/linksync/evolu";
import { bytesToHex } from "@noble/hashes/utils.js";
import * as Ef from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "./config";
import * as D from "./model";
import { resolveRoute } from "./routing";
import * as A from "./services";

const M = "http://localhost:3338";
const MU = LS.MintUrl.make(M);
const R = 2_500_000;
const T0 = 1_700_000_000;
const TS0 = LN.UnixSeconds.make(T0);
const id = (n: string) => createIdFromString<"Transaction">(n);
const czk = D.CzkAmount.make;
const vs = D.VariableSymbol.make;
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const run = Ef.Effect.runPromise;
const ok = Ef.Result.getOrThrow;
const succ = Ef.Result.succeed;
const fail = Ef.Result.fail;
const dec = Ef.Schema.decodeUnknownSync;
const pk0 = () => LT.makeIdentity().pubkey;
const ibanOf = (a: string) => D.czechAccountToIban(ok(D.parseCzechAccount(a)));
const rnd = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const noop = async () => {};
const chatTgt = (pk: LN.Pubkey): D.WithdrawTarget => ({
  kind: "cashu_chat",
  pubkey: pk,
  npub: LN.encodeNpub(pk),
});
const leg = (s = 1_000, q: string | null = "q1"): D.BitcoinLeg => ({
  sats: D.Sats.make(s),
  czkPerBtc: R,
  mintUrl: M,
  paymentRequest: "creqA",
  quoteId: q,
  invoice: q ? "lnbc1test" : null,
});
const memKv = (): EV.KeyValueStorage => {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
};
const store0 = () => {
  const db = SY.makeInMemoryShardDb<SY.LinkyDbSchema>(SY.linkyTableColumns);
  return SY.createLinkyStore(db, createAppOwner(OwnerSecret.orThrow(rnd(32))));
};
const ob0 = () => LN.OutboxStore.fromStringStorage(LT.stubStorage(), "ob");
const setup = () => {
  const { secretKey: sk, pubkey: pk } = LT.makeIdentity();
  const seed = LS.Bip39Seed.make(rnd(64));
  const repos = D.makeRepositories(store0());
  const ledger = D.makeLedger(repos.transactions, memKv());
  const wallet = A.createWallet(A.makeLinkshuRuntime(seed, repos.wallet), sk);
  return { sk, pk, seed, repos, ledger, wallet };
};
const fNostr = (ov: Partial<A.Nostr> = {}) => {
  const inbox: A.InboxHandler[] = [];
  const out: A.OutboxResultHandler[] = [];
  const no = () => Promise.reject(new Error("fake"));
  const nostr: A.Nostr = {
    pubkey: pk0(),
    nprofile: "nprofile1test",
    sendToken: no,
    sendText: no,
    sendPaymentNotice: noop,
    publishProfile: noop,
    queuedRefs: async () => new Set(),
    fetchProfile: async () => null,
    onInboxEvent: (h) => (inbox.push(h), () => {}),
    onOutboxResult: (_p, h) => (out.push(h), () => {}),
    start: () => {},
    ...ov,
  };
  return { nostr, inbox, out };
};
const prf = (a: number) => ({
  id: "00ad268c4d1f5826",
  amount: a,
  secret: `s${a}`,
  C: "02".padEnd(66, "a"),
});
const tok = (a: number, memo: string | null = null) => {
  const d = { mint: M, unit: "sat", memo, proofs: [prf(a)] };
  return LS.encodeToken(dec(LS.DecodedToken)(d));
};
const msg = (from: LN.Pubkey, body: LN.ChatMessageReceived["body"]) =>
  new LN.ChatMessageReceived({
    messageId: LN.RumorId.make("ab".repeat(32)),
    from,
    body,
    replyTo: null,
    root: null,
    editOf: null,
    clientId: null,
    sentAt: TS0,
  });
const enq = (ref: string) =>
  new LN.EnqueueReceipt({
    jobId: LN.OutboxJobId.make(ref),
    ref: LN.OutboxRef.make(ref),
    rumorId: LN.RumorId.make("ef".repeat(32)),
    clientId: LN.ClientId.make(ref),
    sentAt: TS0,
  });
const bp = (ledger: D.Ledger, nostr: A.Nostr, wallet: A.Wallet) =>
  A.createBitcoinPayments({
    ledger,
    nostr,
    wallet,
    czkPerBtc: async () => R,
    mintUrl: async () => M,
    shopName: async () => "Kavárna",
    whenHydrated: noop,
  });
const rcp = (amount: number, operationId = "r1") => {
  const d = {
    operationId,
    tokenText: tok(amount),
    mint: M,
    unit: "sat",
    amount,
  };
  return dec(LS.ReceiveReceipt)(d);
};
const devices: A.Device[] = [];
const stops: (() => void)[] = [];
afterEach(async () => {
  stops.splice(0).forEach((s) => s());
  for (const d of devices.splice(0)) {
    const s = d.session();
    if (s._tag === "SignedIn") await s.services.dispose();
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const refO = (reference: string | string[]) => ({
  transactionDetails: {
    remittanceInformation: {
      structured: { creditorReferenceInformation: { reference } },
    },
  },
});
const bankE = (o: Record<string, unknown> = {}) => ({
  entryReference: "E-1",
  amount: { value: 750.5, currency: "CZK" },
  creditDebitIndicator: "CRDT",
  reversalIndicator: false,
  status: "BOOK",
  entryDetails: refO("VS:0001234567"),
  ...o,
});
const mkWd = async (l: D.Ledger, rec: LN.Pubkey, op?: string) => {
  const w = await l.createWithdrawal({
    kind: "cashu_chat",
    target: LN.encodeNpub(rec),
    amountSats: 100,
    feeSats: null,
    mintUrl: M,
  });
  return op ? l.updateWithdrawal(w.id, { operationId: op }) : w;
};
describe("domain", () => {
  it("routes, money, VS, Czech accounts, SPD, MONETA", () => {
    eq(resolveRoute("setup", "signedOut"), "setup");
    eq(resolveRoute("terminal", "signedOut"), "welcome");
    eq(resolveRoute("pay/a", "signedOut"), "welcome");
    const minC = D.minimumCzkFor(10, 2_300_000);
    eq(D.czkToSats(czk(100), 2_345_678.9), 43);
    eq(D.satsToCzk(50_000, 2_000_000), 100_000);
    eq(D.czkToSats(minC, 2_300_000), 10);
    eq(D.czkToSats(czk(minC - 1), 2_300_000), 9);
    for (const b of ["", "0", "1,234", "abc", "-5"])
      eq(D.parseCzkInput(b), null);
    const syms = Array.from({ length: 200 }, D.generateVariableSymbol);
    eq(
      syms.every((s) => /^[1-9]\d{9}$/.test(s)),
      true,
    );
    eq(new Set(syms).size, 200);
    eq(ibanOf(" 19 - 2000 145 399 / 0800 "), "CZ6508000000192000145399");
    eq(D.parseCzechAccount("2000145399"), fail("invalidFormat"));
    eq(D.parseCzechAccount("19-2000145398/0800"), fail("invalidChecksum"));
    eq(D.parseCzechAccount("19-2000145399/0801"), fail("unknownBank"));
    const acc = ok(D.ibanToCzechAccount("cz65 0800 0000 1920 0014 5399"));
    eq(D.formatCzechAccount(acc), "19-2000145399/0800");
    eq(
      D.ibanToCzechAccount("CZ6608000000192000145399"),
      fail("invalidChecksum"),
    );
    const ib = D.CzechIban.make("CZ5855000000001265098001");
    const pre = `SPD*1.0*ACC:${ib}`;
    const spd = (n: number, rn: string, v?: D.VariableSymbol) =>
      D.buildSpd({
        iban: ib,
        amount: czk(n),
        recipientName: rn,
        variableSymbol: v,
      });
    eq(
      spd(48050, "Kavárna", vs("1234567890")),
      `${pre}*AM:480.50*CC:CZK*RN:Kavarna*X-VS:1234567890*PT:IP`,
    );
    eq(spd(100, " 🙂 "), `${pre}*AM:1.00*CC:CZK*PT:IP`);
    eq(spd(5, "A*B% + c"), `${pre}*AM:0.05*CC:CZK*RN:A%2AB%25 %2B c*PT:IP`);
    const e2e = {
      transactionDetails: { references: { endToEndIdentification: "VS:0009" } },
    };
    const txs = D.readBankTransfers({
      transactions: [
        bankE({
          amount: { value: "1 000,00", currency: "CZK" },
          entryDetails: refO(["KS:0308", "VS:42"]),
        }),
        bankE({ entryReference: null, entryDetails: e2e }),
        bankE({ creditDebitIndicator: "DBIT" }),
        bankE({ reversalIndicator: true }),
        bankE({ amount: { value: 10, currency: "EUR" } }),
        bankE({ status: "FUTR" }),
      ],
    });
    eq(
      txs.map((t) => `${t.amountCzk}:${t.vs}`),
      ["100000:42", "75050:9"],
    );
    const ex = D.readBankTransfers({
      transactions: [
        bankE({ entryReference: "short", amount: { value: 750 } }),
        bankE({ entryReference: "ok" }),
      ],
    });
    const m1 = { vs: vs("1234567"), amountCzk: czk(75_050) };
    eq(D.bankTransferPaying(m1, ex)?.id, "ok");
    eq(D.bankTransferPaying({ ...m1, vs: vs("5") }, ex), null);
    const mIb = ibanOf("2000145399/0600");
    const accs = D.readBankAccounts({
      accounts: [{ id: "main", identification: { iban: mIb.toLowerCase() } }],
    });
    eq(D.bankAccountIdFor(accs, mIb), "main");
  });
  it("NUT-18, targets, pledge rules", () => {
    const np = LN.encodeNprofile(LN.Pubkey.make("a".repeat(64)), [
      "ws://localhost:7777",
    ]);
    const req = D.buildCashuRequest({
      sats: D.Sats.make(2_100),
      mintUrl: M,
      deviceNprofile: np,
      paymentId: "p1",
    });
    const dReq = LS.decodePaymentRequest(req);
    eq([dReq?.amount, dReq?.id, dReq?.mints], [2_100, "p1", [M]]);
    const uri = D.buildBitcoinPaymentUri("lnbc100n1fake", req);
    eq(LS.parseBip321Uri(uri)?.creq, req);
    eq([null, 100, 2_500].map(D.minimumBitcoinSats), [10, 10, 30]);
    const pObj = (n: string, o: Partial<D.Payment> = {}): D.Payment => ({
      id: id(n),
      amountCzk: czk(100),
      tipCzk: null,
      vs: vs("1"),
      status: "pending",
      method: null,
      createdAtSec: 1_000,
      paidAtSec: null,
      bitcoin: leg(100, null),
      cashuReceive: null,
      payerPubkey: null,
      hiddenAtSec: null,
      ...o,
    });
    const p1 = pObj("p1");
    const m2 = pObj("m2", {
      bitcoin: { ...leg(100, null), mintUrl: "https://cashu.cz" },
    });
    const list = [p1, m2, pObj("bk", { bitcoin: null })];
    const tk = (o: Partial<D.IncomingCashu> = {}): D.IncomingCashu => ({
      mint: M,
      amount: 100,
      unit: "sat",
      requestId: id("p1"),
      memo: null,
      ...o,
    });
    eq(D.paymentNamedBy(tk({ amount: 1 }), list), p1);
    eq(D.paymentNamedBy(tk({ requestId: null }), list), null);
    eq(D.paymentNamedBy(tk({ requestId: id("m2") }), list), null);
    eq(D.paymentNamedBy(tk({ unit: "usd" }), list), null);
    const pk = pk0();
    const npub = LN.encodeNpub(pk);
    const inv =
      "lnbc20840n1p4vf3079qypqqqdq6fdshdsapwfhxzgz4ypxv8tts0yxqrrsssp5p9n75rrkt7v9slzhqwmewr5pqjktywd064ge2wpn4jqwm3rr6tzspp5res2cd0mu7y3cg24dmrj90u28mxzll0vexp38elkdvggd53ulrusuhnauhksa5w3rz8ng9p37wr7x8z9v44v2rquk86z48qxuutzfljr3gzx8uxqka2sc2fyymm7jmeu7gent8yadv0nvqmzcmk0phurxtqpwmex3a";
    eq(D.parseWithdrawTarget(`https://linky.fit/p/${npub}`), chatTgt(pk));
    eq(
      D.parseWithdrawTarget(`bitcoin:?lightning=${inv}&creq=creqA`)?.kind,
      "lightning_invoice",
    );
    eq(D.parseWithdrawTarget("bitcoin:alice@example.com?amount=0.0001"), {
      kind: "lightning_address",
      target: "alice@example.com",
    });
    eq(D.parseWithdrawTarget("bitcoin:bc1qxyz?amount=0.1"), null);
    const pl: D.Pledge = {
      pubkey: pk,
      address: "hynek@linky.fit",
      amountCzk: czk(10_000),
      createdAtSec: 1_000,
    };
    const wObj = (n: string, o: Partial<D.Withdrawal> = {}): D.Withdrawal => ({
      id: id(n),
      kind: "cashu_chat",
      status: "pending",
      target: "npub",
      amountSats: 1_000,
      feeSats: 2,
      createdAtSec: 1_100,
      mintUrl: M,
      quoteId: null,
      invoice: null,
      operationId: null,
      error: null,
      pledge: { czk: czk(2_500), sources: [] },
      ...o,
    });
    const ws = [
      wObj("p"),
      wObj("d", { status: "done" }),
      wObj("f", { status: "failed" }),
      wObj("old", { createdAtSec: 900 }),
    ];
    eq(D.pledgeRepaidCzk(pl, ws), 5_000);
    eq(D.pledgeRemainingCzk(pl, ws), 5_000);
    eq(D.isPledgeSettled(pl, ws), false);
    const pa = pObj("a", {
      status: "paid",
      method: "lightning",
      paidAtSec: 1_300,
    });
    const pb = { ...pa, id: id("b"), paidAtSec: 950 };
    const rw = wObj("r", { pledge: { czk: czk(2_500), sources: [id("pb")] } });
    const rs = {
      payments: [pa, pb],
      receipts: [],
      directTransfers: [],
      withdrawals: [rw],
    };
    eq(
      D.unforwardedInflows(pl, rs, 2_000).map((i) => i.id),
      [id("a")],
    );
    eq(D.planForward(czk(10_000), 5_000, R), {
      amountSats: 4_000,
      czk: 10_000,
    });
    eq(D.planForward(czk(1), 5_000, R), { amountSats: 1, czk: 1 });
  });
});
describe("storage", () => {
  it("Linky seed, legacy settings, ledger invariants", async () => {
    const share =
      "item lilac academic academic armed dress review premium imply typical dominant daisy voting random agency bike dive being coastal rocky";
    const acc = await run(D.deriveAccount(share));
    eq(
      acc.npub,
      "npub1emlla45qgkxa0n6yj243m0uygv6332atrxckg7z5c4226lg3ke2qxdfpgk",
    );
    eq(
      LN.encodeNsec(acc.secretKey),
      "nsec13lzw09lv9pd6zqtfxykleu8ny8hh0ux37r7qedcghz82m7mmwqjsaj430k",
    );
    eq(
      acc.appMnemonic,
      "diet swift world sand heart donate squeeze never inner glove ability exist",
    );
    eq(
      bytesToHex(acc.cashuSeed),
      "650b25127a8e53204e5da804137f545a0cb1fa4497e5833b67768817b6aa50e6d34c28db7a47f79ba0582e3c009535a247f3cc953b37850683738197a1710f29",
    );
    const st = SY.makeSettingsRepository(store0());
    await run(st.setRaw(D.BITCOIN_QR_SETTING_KEY, "combined"));
    await run(st.setRaw(D.SHOP_SETTING_KEY, '{"name":"Kavárna"}'));
    eq(await run(D.readBitcoinQrMode(st)), "universal");
    eq(await run(D.readShop(st)), {
      name: "Kavárna",
      iban: null,
      picture: null,
    });
    const kv = memKv();
    const { repos } = setup();
    const l = D.makeLedger(repos.transactions, kv);
    await run(
      repos.transactions.insert({
        id: createId<"Transaction">(),
        createdAtSec: T0,
        direction: "in",
        status: "ok",
        method: "cashu_chat",
        amount: 21,
        detailsJson: '{"note":"Linky"}',
      }),
    );
    eq((await l.records()).payments, []);
    const p = await l.createPayment(czk(25_000), czk(500));
    const pB = await l.attachBitcoinLeg(p, leg());
    eq(await l.completePayment(pB, "lightning"), true);
    const doneP = (await l.payment(p.id))!;
    eq(doneP.tipCzk, 500);
    eq(await l.cancelPayment(doneP), false);
    const c = await l.createPayment(czk(100));
    eq(await l.cancelPayment(c), true);
    eq(await l.completePayment((await l.payment(c.id))!, "bank"), true);
    const exp = await l.attachBitcoinLeg(
      await l.createPayment(czk(100)),
      leg(),
    );
    await l.clearLightningQuote(exp);
    eq((await l.payment(exp.id))?.bitcoin?.quoteId, null);
    const rb = { operationId: "r1", method: "cashu" as const, paymentId: null };
    await l.recordReceipt({ ...rb, sats: 99 });
    await l.recordReceipt({ ...rb, sats: 50 });
    eq(await l.hasReceipt("r1"), true);
    eq(
      (await l.records()).receipts.map((r) => r.sats),
      [99],
    );
    const dt = {
      operationId: "r2",
      sats: 300,
      czkPerBtc: R,
      mintUrl: M,
      payerPubkey: pk0(),
      note: "Za kávu",
    };
    await l.recordDirectTransfer(dt);
    await l.recordDirectTransfer({ ...dt, sats: 50 });
    eq(
      (await l.records()).directTransfers.map((x) => x.sats),
      [300],
    );
    eq(D.makeLedger(repos.transactions, kv).ownedHere().has(p.id), true);
    eq(D.makeLedger(repos.transactions, memKv()).ownedHere().size, 0);
    const wd = await l.createWithdrawal({
      kind: "lightning_invoice",
      target: "lnbc1",
      amountSats: 333,
      feeSats: null,
      mintUrl: M,
      quoteId: "mq",
      invoice: "lnbc1",
    });
    eq(wd.id, SY.transactionIdForQuote("melt", MU, LS.QuoteId.make("mq")));
    await l.finishWithdrawal(wd.id, { status: "done", feeSats: 3 });
    await l.finishWithdrawal(wd.id, { status: "failed", error: "late" });
    const [w0] = (await l.records()).withdrawals;
    eq([w0?.status, w0?.feeSats], ["done", 3]);
  });
});
describe("services", () => {
  it("bankPayments connect & watch", async () => {
    const iban = ibanOf("2000145399/0600");
    const token = "t".repeat(32);
    const tx = (v: string, n: number): D.BankTransfer => ({
      id: `${v}-${n}`,
      amountCzk: czk(n * 100),
      vs: vs(v),
    });
    const over = (
      on: boolean,
      accs?: D.BankAccount[],
      hist?: (n: number) => D.BankTransfer[],
    ) => {
      const { ledger } = setup();
      let stored: D.MonetaConnection | null = on
        ? { token, accountId: "a1", iban }
        : null;
      let n = 0;
      const api: A.MonetaApi = {
        accounts: async () => succ(accs ?? [{ id: "a1", iban }]),
        transactions: async () => succ((hist ?? (() => []))((n += 1))),
      };
      const srv = A.createBankPayments({
        ledger,
        api,
        connection: async () => stored,
        saveConnection: async (c) => void (stored = c),
        shopIban: async () => iban,
        pollMs: 10,
        backoffMs: 30,
      });
      stops.push(srv.stop);
      return { ledger, srv, conn: () => stored };
    };
    eq(await over(false).srv.connect("x y"), fail("invalid-token"));
    const oth = over(false, [{ id: "x", iban: ibanOf("19-2000145399/0600") }]);
    eq(await oth.srv.connect(token), fail("account-not-visible"));
    eq(oth.conn(), null);
    let pVs = "1";
    const w = over(true, undefined, (k) =>
      k === 1 ? [] : k === 2 ? [tx(pVs, 99)] : [tx(pVs, 100)],
    );
    const p = await w.ledger.createPayment(czk(10_000));
    pVs = p.vs;
    const states: A.BankWatchState[] = [];
    const un = w.srv.watch(p.id, (s) => states.push(s));
    await expect
      .poll(async () => (await w.ledger.payment(p.id))?.status)
      .toBe("paid");
    un();
    eq((await w.ledger.payment(p.id))?.method, "bank");
    eq(states.includes("watching"), true);
  });
  it("bitcoinPayments settlement, NUT-18, direct, replays, errors", async () => {
    const payer = pk0();
    const dMsg = (a: number, n: string) =>
      msg(
        payer,
        new LN.TokenBody({ token: LN.CashuTokenText.make(tok(a, n)) }),
      );
    const nut = (pid: string, a = 100) => {
      const text = JSON.stringify({
        id: pid,
        mint: M,
        unit: "sat",
        proofs: [prf(a)],
      });
      return msg(payer, new LN.TextBody({ text }));
    };
    const withH = async (
      ans: Ef.Result.Result<LS.ReceiveReceipt, LS.ReceiveError>,
      ov: Partial<A.Wallet> = {},
    ) => {
      const { ledger, wallet } = setup();
      const f = fNostr();
      bp(ledger, f.nostr, { ...wallet, ...ov, receive: async () => ans });
      const p = await ledger.createPayment(czk(2_500));
      const pr = D.buildCashuRequest({
        sats: D.Sats.make(100),
        mintUrl: M,
        deviceNprofile: "nprofile1test",
        paymentId: p.id,
      });
      await ledger.attachBitcoinLeg(p, {
        ...leg(100, `q-${p.id}`),
        paymentRequest: pr,
      });
      return { ledger, h: f.inbox[0]!, id: p.id };
    };
    const s0 = setup();
    const { id: p0 } = await s0.ledger.createPayment(czk(2_500));
    const topL = Ef.Layer.succeed(LS.Topup, {
      start: (d) =>
        Ef.Effect.promise(async () => {
          const p = await s0.ledger.payment(p0);
          if (p)
            await s0.ledger.completePayment(p, {
              cashuReceive: { operationId: "r1", sats: 1_000 },
            });
        }).pipe(
          Ef.Effect.as({
            quote: new LS.TopupQuote({
              quoteId: LS.QuoteId.make("q1"),
              mint: d.mint,
              amount: d.amount,
              invoice: LS.Bolt11Invoice.make("lnbc1"),
              expiresAt: null,
              locked: true,
            }),
            result: Ef.Effect.never,
          }),
        ),
      adopt: () => Ef.Effect.die("u"),
      resumePending: () => Ef.Effect.succeed([]),
    });
    const base = LS.linkshuServices({ bip39Seed: s0.seed }).pipe(
      Ef.Layer.provideMerge(LS.Inspector.disabled),
    );
    const rt = Ef.ManagedRuntime.make(Ef.Layer.merge(base, topL));
    const b0 = bp(s0.ledger, fNostr().nostr, { ...s0.wallet, runtime: rt });
    eq(await b0.request(p0), null);
    eq((await s0.ledger.payment(p0))?.bitcoin, null);
    await rt.dispose();
    const a = await withH(succ(rcp(100)));
    await a.h(nut(a.id, 101), "live");
    eq((await a.ledger.payment(a.id))?.method, "cashu");
    const b = await withH(succ(rcp(99)));
    await b.h(nut(b.id), "live");
    eq((await b.ledger.payment(b.id))?.status, "pending");
    eq((await b.ledger.records()).directTransfers[0]?.sats, 99);
    const c = await withH(succ(rcp(299)));
    await c.h(dMsg(300, "Za kávu\na dort"), "live");
    eq((await c.ledger.records()).directTransfers[0]?.note, "Za kávu a dort");
    const d = await withH(succ(rcp(100, "r2")));
    await d.ledger.completePayment(
      (await d.ledger.payment(d.id))!,
      "lightning",
    );
    await d.h(nut(d.id), "live");
    eq((await d.ledger.records()).receipts[0]?.paymentId, d.id);
    const known = (net?: number) =>
      fail(
        new LS.TokenAlreadyKnown({
          operationId: LS.OperationId.make("r1"),
          ...(net !== undefined && { receivedAmount: LS.Amount.make(net) }),
        }),
      );
    const k1 = await withH(known(299), { isReceived: async () => true });
    await k1.h(dMsg(300, "Za kávu"), "backfill");
    await k1.h(dMsg(300, "Za kávu"), "backfill");
    eq(
      (await k1.ledger.records()).directTransfers.map((x) => x.sats),
      [299],
    );
    const replay = await withH(known(99), { isReceived: async () => true });
    await replay.h(nut(replay.id, 100), "backfill");
    eq((await replay.ledger.payment(replay.id))?.status, "pending");
    eq((await replay.ledger.records()).directTransfers[0]?.sats, 99);
    const paid = await withH(known(100), { isReceived: async () => true });
    await paid.h(nut(paid.id, 101), "backfill");
    eq((await paid.ledger.payment(paid.id))?.method, "cashu");
    const another = await paid.ledger.attachBitcoinLeg(
      await paid.ledger.createPayment(czk(2500)),
      leg(100),
    );
    await paid.h(nut(another.id, 101), "backfill");
    eq((await paid.ledger.payment(another.id))?.status, "pending");
    const unknownFee = await withH(known(), { isReceived: async () => true });
    await expect(
      unknownFee.h(nut(unknownFee.id), "backfill"),
    ).rejects.toMatchObject({ _tag: "TokenAlreadyKnown" });
    eq((await unknownFee.ledger.payment(unknownFee.id))?.status, "pending");
    const k2 = await withH(known(), { isReceived: async () => false });
    await k2.h(nut(k2.id), "backfill");
    eq((await k2.ledger.payment(k2.id))?.status, "pending");
    const k3 = await withH(
      fail(new LS.MintUnreachable({ mint: MU, detail: null })),
    );
    await expect(k3.h(nut(k3.id), "live")).rejects.toMatchObject({
      _tag: "MintUnreachable",
    });
  });
  it("withdrawals quote, relay settle, failure return, resume", async () => {
    const rec = pk0();
    const toL = chatTgt(rec);
    const q = setup();
    const wq = A.createWithdrawals(q.ledger, fNostr().nostr, {
      ...q.wallet,
      richestMint: async () => ({ mint: MU, sats: 1_000 }),
      inputFeePpk: async () => 100,
      availableProofCount: async () => 15,
    });
    eq(ok(await wq.quote(toL)).amountSats, 998);
    eq(ok(await wq.quote(toL, { amountSats: 500 })).totalSats, 502);
    eq(await wq.quote(toL, { amountSats: 999 }), fail("insufficient-funds"));
    const relay = LN.RelayUrl.make("wss://relay.test");
    const ob = ob0();
    const a = setup();
    const pool = LT.poolFor(new Map([[relay, new LT.FakeRelay()]]));
    const tr = Ef.Layer.succeed(
      LN.NostrTransport,
      LN.makeRelayPoolTransport(pool),
    );
    const rt = A.makeLinkstrRuntime(a.sk, [relay], false, ob, tr);
    const nostr = A.createNostr(rt, a.pk, [relay], ob);
    const forgot: string[] = [];
    A.createWithdrawals(a.ledger, nostr, {
      ...a.wallet,
      forgetSend: async (o) => void forgot.push(o),
    });
    const w1 = await mkWd(a.ledger, rec, "s1");
    nostr.start();
    await nostr.sendToken(rec, tok(100), `fazole.withdrawal:${w1.id}`);
    await expect
      .poll(async () => (await a.ledger.records()).withdrawals[0]?.status, {
        timeout: 5_000,
      })
      .toBe("done");
    eq(forgot, ["s1"]);
    await rt.dispose();
    const c = setup();
    const fc = fNostr();
    const retC: string[] = [];
    A.createWithdrawals(c.ledger, fc.nostr, {
      ...c.wallet,
      returnSend: async (o) => (retC.push(o), true),
    });
    const w3 = await mkWd(c.ledger, rec, "s1");
    const jobFail = new LN.OutboxJobFailed({
      jobId: LN.OutboxJobId.make("j1"),
      ref: LN.OutboxRef.make(`fazole.withdrawal:${w3.id}`),
      reason: "identity-changed",
      detail: "",
    });
    await fc.out[0]?.(jobFail);
    eq(retC, ["s1"]);
    eq((await c.ledger.records()).withdrawals[0]?.status, "failed");
    const r1 = setup();
    const queued: string[] = [];
    const ret1: string[] = [];
    const pSend = (sid: string, amount: number) =>
      dec(LS.TokenTransfer)({
        id: sid,
        kind: "send",
        status: "pending",
        tokenText: tok(amount),
        mint: M,
        unit: "sat",
        amount,
        error: null,
        createdAt: T0,
      });
    const fn1 = fNostr({
      sendToken: async (_t, _k, ref) => (queued.push(ref), enq(ref)),
    });
    const wr1 = A.createWithdrawals(r1.ledger, fn1.nostr, {
      ...r1.wallet,
      pendingSends: async () => [pSend("s1", 100), pSend("s2", 200)],
      returnSend: async (o) => (ret1.push(o), true),
    });
    const res1 = await mkWd(r1.ledger, rec, "s1");
    const cut1 = await mkWd(r1.ledger, rec);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 3 * 60_000);
    await wr1.resume();
    const st = (await r1.ledger.records()).withdrawals;
    eq(ret1, ["s2"]);
    eq(queued, [`fazole.withdrawal:${res1.id}`]);
    eq(st.find((x) => x.id === cut1.id)?.error, "Interrupted");
  });
  it("pledges forwards owned inflows once, caps/shrinks, closes, skips unowned", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const pledger = pk0();
    const contact = { pubkey: pledger, address: "hynek@linky.fit" };
    const over = (bal = Infinity, repos = setup().repos) => {
      const ledger = D.makeLedger(repos.transactions, memKv());
      const qOf = (
        target: D.WithdrawTarget,
        amountSats: number,
        wholeBalance: boolean,
      ): A.WithdrawalQuote => ({
        target,
        mint: MU,
        amountSats,
        feeSats: 2,
        totalSats: amountSats + 2,
        wholeBalance,
        plan: { kind: "send", to: pledger },
      });
      const withdrawals: A.Withdrawals = {
        quote: async (t, req) =>
          req?.amountSats === undefined
            ? succ(qOf(t, bal - 2, true))
            : req.amountSats + 2 > bal
              ? fail("insufficient-funds")
              : succ(qOf(t, req.amountSats, false)),
        execute: async (q, eo) =>
          succ({
            status: "pending" as const,
            withdrawal: await ledger.createWithdrawal({
              kind: "cashu_chat",
              target: LN.encodeNpub(pledger),
              amountSats: q.amountSats,
              feeSats: 2,
              mintUrl: M,
              pledge: eo?.pledge,
            }),
          }),
        resume: noop,
      };
      const pledges = A.createPledges({
        ledger,
        settings: repos.settings,
        nostr: fNostr().nostr,
        withdrawals,
        czkPerBtc: async () => R,
        whenHydrated: noop,
      });
      const inflow = async (sats: number) => {
        const p = await ledger.createPayment(czk(2_500));
        await ledger.completePayment(
          await ledger.attachBitcoinLeg(p, leg(sats, `q-${sats}`)),
          "lightning",
        );
      };
      return { repos, ledger, pledges, inflow };
    };
    const a = over();
    await a.pledges.open(contact, czk(10_000));
    await expect(
      a.pledges.open({ pubkey: pk0(), address: null }, czk(1)),
    ).rejects.toThrow();
    await a.inflow(5_000);
    await a.pledges.reconcile();
    await a.pledges.reconcile();
    const [rep] = (await a.ledger.records()).withdrawals;
    eq(rep?.amountSats, 4_000);
    await a.ledger.finishWithdrawal(rep!.id, { status: "done" });
    await a.pledges.reconcile();
    eq(await a.pledges.current(), null);
    const c = over(1_000);
    await c.pledges.open(contact, czk(10_000));
    await c.inflow(1_000);
    await c.pledges.reconcile();
    eq((await c.ledger.records()).withdrawals[0]?.amountSats, 998);
    const t1 = over();
    const t2 = over(Infinity, t1.repos);
    await t1.pledges.open(contact, czk(10_000));
    await t2.ledger.recordReceipt({
      operationId: "t1",
      method: "lightning",
      sats: 1_000,
      paymentId: null,
    });
    await Promise.all([t1.pledges.reconcile(), t2.pledges.reconcile()]);
    eq((await t1.ledger.records()).withdrawals, []);
  });
  it("device wipes counters on restore & handles unavailable storage", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let reloads = 0;
    const kv = memKv();
    const lkv = LS.makeInMemoryKeyValueStore();
    const cfg: AppConfig = {
      nostrRelays: [],
      evoluRelayDefaults: [],
      recommendedEvoluRelays: [],
      mintUrl: M,
      allowInsecureLocalhostRelays: false,
      blossomServerUrl: "https://b.ex",
    };
    const platform: A.DevicePlatform = {
      kv,
      openStore: async () => store0(),
      servicePorts: () => ({
        kv,
        outboxStore: ob0(),
        keyValueStore: Ef.Layer.succeed(LS.KeyValueStore, lkv),
      }),
      saveRecoverySeed: () => {},
      reload: () => void (reloads += 1),
      resetDevice: () => {},
    };
    const d1 = A.createDevice(cfg, platform);
    devices.push(d1);
    await d1.createAccount({ name: "Kavárna", iban: null, picture: null });
    const ctr = "linkshu.detCounter.https%3A%2F%2Fmint.example.sat.00ff";
    const seen = "linkshu.seenMints.https%3A%2F%2Fmint.example";
    await run(lkv.set(ctr, "42"));
    await run(lkv.set(seen, "42"));
    await d1.restoreAccount(await run(D.createRecoverySeed));
    eq(await run(lkv.get(ctr)), null);
    eq(await run(lkv.get(seen)), "42");
    eq(reloads, 1);
    const d2 = A.createDevice(cfg, {
      ...platform,
      openStore: async () => {
        throw new EV.DeviceStorageUnavailableError();
      },
    });
    devices.push(d2);
    await vi.waitFor(() =>
      eq(d2.session(), { _tag: "Failed", reason: "storageUnavailable" }),
    );
  });
});
const mintUp = await fetch(`${M}/v1/info`, {
  signal: AbortSignal.timeout(1_000),
}).then(
  (r) => r.ok,
  () => false,
);
describe.runIf(mintUp)("local mint e2e", () => {
  it(
    "Lightning/Cashu & whole-balance withdrawal",
    { timeout: 120_000 },
    async () => {
      const { ledger, wallet } = setup();
      const sent: string[] = [];
      const f = fNostr({
        sendToken: async (_t, t, ref) => (sent.push(t), enq(ref)),
      });
      const payments = bp(ledger, f.nostr, wallet);
      const wd = A.createWithdrawals(ledger, f.nostr, wallet);
      const cust = setup().wallet;
      const top = (n: number) =>
        Ef.Effect.flatMap(LS.Topup, (t) =>
          t.start(new LS.TopupDraft({ mint: MU, amount: LS.Amount.make(n) })),
        );
      const runC = <X, E>(e: Ef.Effect.Effect<X, E, LS.LinkshuServices>) =>
        cust.runtime.runPromise(Ef.Effect.result(e));
      ok(
        await runC(
          Ef.Effect.scoped(Ef.Effect.flatMap(top(3_000), (h) => h.result)),
        ),
      );
      const ln = await ledger.createPayment(czk(2_500));
      eq(await payments.request(ln.id), null);
      await expect
        .poll(async () => (await ledger.payment(ln.id))?.status, {
          timeout: 30_000,
        })
        .toBe("paid");
      const cashu = await ledger.createPayment(czk(1_000));
      const pr = D.buildCashuRequest({
        sats: D.Sats.make(400),
        mintUrl: M,
        deviceNprofile: f.nostr.nprofile,
        paymentId: cashu.id,
      });
      await ledger.attachBitcoinLeg(cashu, {
        ...leg(400, null),
        paymentRequest: pr,
      });
      const sd = new LS.SendDraft({
        mint: MU,
        amount: LS.Amount.make(400),
        produceAs: "issued",
        includeRecipientFee: true,
      });
      const sr = ok(await cust.call(LS.Send, (s) => s.send(sd)));
      const payload = LS.encodePaymentRequestPayload({
        id: LS.PaymentRequestId.make(cashu.id),
        mint: sr.mint,
        unit: sr.unit,
        proofs: sr.proofs,
      });
      await f.inbox[0]!(msg(pk0(), new LN.TextBody({ text: payload })), "live");
      eq((await ledger.payment(cashu.id))?.method, "cashu");
      const inv = ok(
        await runC(
          Ef.Effect.scoped(Ef.Effect.map(top(333), (h) => h.quote.invoice)),
        ),
      );
      const invQ = ok(
        await wd.quote({
          kind: "lightning_invoice",
          invoice: LS.Bolt11Invoice.make(inv),
          amountSats: 333,
        }),
      );
      eq(ok(await wd.execute(invQ)).status, "done");
      eq(
        ok(await wd.execute(ok(await wd.quote(chatTgt(pk0()))))).status,
        "pending",
      );
      eq(sent.length, 1);
      eq((await wallet.balances()).total, 0);
      await payments.stop();
    },
  );
});
