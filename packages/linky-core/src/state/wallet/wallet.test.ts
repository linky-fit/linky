import * as L from "@linky-fit/linkshu";
import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import * as N from "@linky-fit/linkstr";
import { LinkstrNotConfigured } from "@linky-fit/linkstr-react";
import { createIdFromString } from "@linky-fit/linksync";
import { Exit, Option, Result, Schema } from "effect";
import { getPublicKey, nip19 } from "nostr-tools";
import { afterEach, assert, describe, expect, it, vi } from "vitest";
import { NO_WRITE } from "../../lib/misc";
import type { CashuPaymentRequestMessageInfo as ReqInfo } from "../../lib/wallet";
import * as Tst from "../../testing/index";
import type { CashuTransferLifecycle, LinkshuCommands } from "../linkshu";
import * as W from "../wallet";
const { fetchLnurl } = vi.hoisted(() => ({
  fetchLnurl:
    vi.fn<
      (
        t: string,
        a: number,
        c?: string,
        p?: L.LnurlPayPreview | null,
      ) => Promise<L.LnurlPayInvoiceResult>
    >(),
}));
vi.mock("../../lib/wallet", async (orig) => ({
  ...(await orig<typeof import("../../lib/wallet")>()),
  makeLnurlInvoiceFetcher: () => fetchLnurl,
  inferLightningAddressFromLnurlTarget: (t: string) =>
    t.includes("@") ? t : null,
}));
const [MAIN, MINT, FOR, TGT] = [
  "https://cashu.cz",
  "https://mint.example",
  "https://foreign.example",
  "https://target.example",
];
const CID = createIdFromString<"Contact">("contact");
const myNpub = nip19.npubEncode(getPublicKey(Tst.createSecretKey(1)));
const myNsec = nip19.nsecEncode(Tst.createSecretKey(1));
const peerPk = N.Pubkey.make(getPublicKey(Tst.createSecretKey(2)));
const peerNpub = nip19.npubEncode(peerPk);
const sentAt = N.UnixSeconds.make(1_730_000_000);
const fb = N.ClientId.make("fb");
const [amt, nneg, mUrl, qId, opId] = [
  L.Amount.make,
  L.NonNegativeAmount.make,
  L.MintUrl.make,
  L.QuoteId.make,
  L.OperationId.make,
];
const [ok, fail, dec] = [Result.succeed, Result.fail, Schema.decodeUnknownSync];
const has = (o: Record<string, unknown>) => expect.objectContaining(o);
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const mo = (a: unknown, b: Record<string, unknown>) =>
  expect(a).toMatchObject(b);
const no = (a: unknown, b?: unknown, c?: unknown) => {
  expect(a).not.toHaveBeenCalled();
  if (b) expect(b).not.toHaveBeenCalled();
  if (c) expect(c).not.toHaveBeenCalled();
};
const once = (a: unknown, b?: unknown) => {
  expect(a).toHaveBeenCalledOnce();
  if (b) expect(b).toHaveBeenCalledOnce();
};
const cw = (fn: unknown, a: unknown, b?: unknown) =>
  b === undefined
    ? expect(fn).toHaveBeenCalledWith(a)
    : expect(fn).toHaveBeenCalledWith(a, b);
const proof = dec(L.Proof)({
  id: "00ad268c4d1f5826",
  amount: 600,
  secret: "ps",
  C: `02${"ab".repeat(32)}`,
});
const sendRcpt = new L.SendReceipt({
  operationId: opId("s1"),
  tokenText: L.TokenText.make(
    Tst.buildCashuToken({ amounts: [600], mint: MINT }),
  ),
  proofs: [proof],
  mint: mUrl(MINT),
  unit: L.CurrencyUnit.make("sat"),
  amount: amt(600),
  lockTo: null,
  changeAmount: nneg(400),
  feePaid: nneg(0),
});
const meltRcpt = (p: number) =>
  dec(L.MeltReceipt)({
    mint: MINT,
    quoteId: "q1",
    paidAmount: p,
    feeReserve: 2,
    feePaid: 1,
    changeAmount: 1,
    swapFee: 1,
  });
const meltCost = (a: number, r: number, i: number) =>
  new L.MeltCost({
    quote: dec(L.MeltQuote)({
      quoteId: "q1",
      mint: MINT,
      amount: a,
      feeReserve: r,
      expiresAt: null,
    }),
    inputFee: nneg(i),
    maxTotal: amt(a + r + i),
  });
const pend = (a: number) =>
  new L.PaymentPending({
    mint: mUrl(MINT),
    quoteId: qId("q1"),
    operationId: opId("op1"),
    amount: amt(a),
  });
const insErr = (r: number, a: number, mint = MINT) =>
  fail(
    new L.InsufficientFunds({
      mint: mUrl(mint),
      required: amt(r),
      available: nneg(a),
    }),
  );
const mInfo = (supportsP2pk = true) =>
  dec(L.MintInfo)({
    url: TGT,
    name: null,
    inputFeePpk: 100,
    supportsMpp: false,
    supportsP2pk,
    isFakeLightning: false,
    iconUrl: null,
  });
type SwIn = { sourceMint: string; targetMint: string; amountSat?: number };
const swapEst = (m: SwIn, f: number) => {
  const amount = m.amountSat ?? 1;
  return Tst.autoswapEstimateOf({
    sourceMint: m.sourceMint,
    targetMint: m.targetMint,
    amount,
    lightningFeeReserve: f,
    inputFee: 0,
    totalFromSource: amount + f,
  });
};
const swapRcpt = (m: SwIn) =>
  Tst.autoswapReceiptOf({
    sourceMint: m.sourceMint,
    targetMint: m.targetMint,
    movedAmount: m.amountSat ?? 1,
    feePaid: 4,
    operationId: "m1",
  });
const recRpt = (a = 12) =>
  new L.ReclaimReport({
    reclaimedAmount: nneg(a),
    reclaimedProofs: [L.ProofId.make("p1")],
    spentProofs: [],
    unresolvedProofs: [],
  });
const resRpt = (unavailableMints: L.MintUrl[] = []) =>
  new L.RestoreReport({
    restoredAmount: nneg(0),
    restoredProofs: 0,
    scannedMints: [],
    unavailableMints,
  });
const makeLc = (
  o: Partial<CashuTransferLifecycle> = {},
): CashuTransferLifecycle => ({
  reclaim: vi.fn(async () => recRpt()),
  checkIssuedClaims: vi.fn(
    async () => new L.IssuedClaimReport({ claimed: [] }),
  ),
  importLegacyRows: vi.fn(),
  importOperation: vi.fn(),
  importProofs: vi.fn(),
  markExternalized: vi.fn(async () => ok(undefined)),
  markIssued: vi.fn(async () => ok(undefined)),
  forget: vi.fn(async () => ok(undefined)),
  returnToWallet: vi.fn(async () => ok(new L.ReceiveReceipt({ ...sendRcpt }))),
  ...o,
});
type EnqIn = Parameters<W.PaymentsDeps["linkstr"]["enqueueOutbox"]>[0];
const enqOk = (i: EnqIn) =>
  Exit.succeed(Tst.enqueueReceiptOf(i.ref, i.op.draft.clientId ?? fb, sentAt));
const makeLinkstr = () => ({
  enqueueOutbox: vi.fn<W.PaymentsDeps["linkstr"]["enqueueOutbox"]>(async (i) =>
    enqOk(i),
  ),
  sendPaymentNotice: vi.fn<W.PaymentsDeps["linkstr"]["sendPaymentNotice"]>(
    async (d) =>
      Exit.succeed(Tst.paymentNoticeReceiptOf(d.clientId ?? fb, sentAt)),
  ),
});
const makeChat = (id = "m1") => ({
  appendLocalNostrMessage: vi.fn(() => ({ id, written: NO_WRITE })),
  updateLocalNostrMessage: vi.fn(() => NO_WRITE),
  latestMessages: () => [],
});
const paySetup = ({
  balances = { [MINT]: 1_000 },
  isOnline = () => true,
  lc = makeLc(),
  ...ov
}: {
  balances?: Record<string, number>;
  isOnline?: () => boolean;
  lc?: CashuTransferLifecycle;
} & Partial<W.PaymentsDeps["linkshu"]> = {}) => {
  const l = {
    autoswapCashu: vi.fn(ov.autoswapCashu ?? (async (m) => ok(swapRcpt(m)))),
    cashuTransferLifecycle: lc,
    estimateAutoswapCashu: vi.fn(
      ov.estimateAutoswapCashu ?? (async (m) => ok(swapEst(m, 10))),
    ),
    fetchMintInfo: vi.fn(ov.fetchMintInfo ?? (async () => ok(mInfo()))),
    meltCashuInvoice: vi.fn(
      ov.meltCashuInvoice ?? (async () => ok(meltRcpt(40))),
    ),
    quoteCashuMelt: vi.fn(
      ov.quoteCashuMelt ?? (async () => ok(meltCost(40, 2, 1))),
    ),
    readWalletBalances: vi.fn(async () => Tst.walletBalancesOf(balances)),
    sendCashuToken: vi.fn(ov.sendCashuToken ?? (async () => ok(sendRcpt))),
  };
  const n = makeLinkstr();
  const log = vi.fn<W.PaymentsDeps["logPaymentEvent"]>();
  const c = W.makePaymentsCommands({
    allowHttpPost: false,
    allowTestMints: true,
    defaultMint: MINT,
    lnurlProxyOrigin: null,
    mainMintUrl: MAIN,
    currentNpub: myNpub,
    currentNsec: "nsec-test",
    isOnline,
    linkshu: l,
    linkstr: n,
    logPaymentEvent: log,
    chat: makeChat(),
    mintFeePpk: () => 100,
    mintReachability: W.makeMintReachability(),
    ops: W.makeWalletOps(() => {}),
    userMints: () => [MINT, FOR],
  });
  return { c, l, n, log, lc };
};
const alice = { id: CID, name: "Alice", npub: peerNpub };
const qFor = {
  _tag: "Quoted" as const,
  amount: 40,
  fee: 3,
  mint: mUrl(FOR),
  quoteId: qId("q1"),
  maxTotal: amt(43),
};
const reqId = PaymentRequestId.make("req-1");
const relay = N.RelayUrl.make("wss://payee.example");
const mkReq = (o: Partial<ReqInfo> = {}): ReqInfo => ({
  amount: 600,
  description: "coffee",
  encodedRequest: "creqA",
  lockTo: null,
  mintUrls: [MINT],
  mintsAdvisory: false,
  outsideMintFee: 0,
  preferredTransport: "nostr",
  requestId: reqId,
  transportNprofile: "nprofile",
  transportPostUrl: null,
  transportPubkeyHex: peerPk,
  transportRelays: [relay],
  unit: "sat",
  ...o,
});
const dirQ: W.PaymentRequestQuote = {
  _tag: "Direct",
  amount: 600,
  fee: 1,
  mint: mUrl(MINT),
  methodFee: 0,
};
const lnQ: W.PaymentRequestQuote = {
  _tag: "Lightning",
  amount: 600,
  fee: 10,
  sourceMint: mUrl(FOR),
  targetMint: TGT,
  addsMint: true,
  moveAmount: 602,
};
const postReq = mkReq({
  transportPubkeyHex: null,
  transportNprofile: null,
  transportPostUrl: "https://shop.example/pay",
  transportRelays: [],
});
const payR = (
  h: ReturnType<typeof paySetup>,
  request: ReqInfo,
  quote: W.PaymentRequestQuote,
  recipient: typeof alice | null = alice,
  ex: {
    replyContext?: {
      replyToId: string;
      rootMessageId: string;
      replyToContent: string;
    };
    isPaymentAuthorized?: () => boolean;
  } = {},
) => h.c.payPaymentRequest({ request, quote, recipient, ...ex });
afterEach(() => vi.clearAllMocks());
describe("payments", () => {
  it("quotes invoices, enforces confirmed mint, handles pending & mint-move", async () => {
    const s = paySetup();
    const inv0 = Tst.makeLightningInvoice("");
    const q0 = await s.c.quoteLightningInvoice(inv0, 40);
    eq(q0, {
      _tag: "Quoted",
      amount: 40,
      fee: 3,
      mint: MINT,
      quoteId: "q1",
      maxTotal: 43,
    });
    cw(s.l.quoteCashuMelt, { invoice: inv0, mint: MINT, amountSat: 40 });
    const inv1 = Tst.makeLightningInvoice("400n");
    await s.c.quoteLightningInvoice(inv1, 7);
    expect(s.l.quoteCashuMelt).toHaveBeenLastCalledWith({
      invoice: inv1,
      mint: MINT,
    });
    const both = { [MINT]: 1_000, [FOR]: 1_000 };
    const s2 = paySetup({ balances: both });
    await s2.c.payLightningInvoice("ln1", { quote: qFor });
    const conf = { quoteId: "q1", maxTotal: 43 };
    cw(s2.l.meltCashuInvoice, { invoice: "ln1", mint: FOR, confirmed: conf });
    const s3 = paySetup({
      balances: both,
      meltCashuInvoice: async ({ mint }) =>
        mint === FOR
          ? fail(new L.MintUnreachable({ mint: mUrl(FOR), detail: "down" }))
          : ok(meltRcpt(40)),
    });
    eq(await s3.c.payLightningInvoice("ln1", { quote: qFor }), {
      _tag: "NetworkError",
    });
    eq(
      s3.l.meltCashuInvoice.mock.calls.map(([a]) => a.mint),
      [FOR],
    );
    let off = false;
    const s4 = paySetup({
      balances: both,
      isOnline: () => {
        const r = !off;
        off = false;
        return r;
      },
      meltCashuInvoice: async () => ((off = true), fail(pend(40))),
    });
    eq(await s4.c.payLightningInvoice("ln1"), {
      _tag: "Pending",
      pending: pend(40),
    });
    once(s4.l.meltCashuInvoice);
    const d4 = { lightningInvoice: "ln1", meltQuoteId: "q1" };
    cw(s4.log, has({ amount: 40, details: d4, phase: "melt", status: "ok" }));
    const s5 = paySetup({ balances: { [MINT]: 1_500, [FOR]: 1_000 } });
    const r5 = await s5.c.payLightningInvoice(Tst.makeLightningInvoice());
    eq(r5, {
      _tag: "NeedsMintMove",
      fromMint: FOR,
      toMint: MINT,
      amountSat: 2_000,
    });
    no(s5.l.meltCashuInvoice);
  });
  it("handles LNURL pending, full-balance ladder, and non-retryable rejection", async () => {
    fetchLnurl.mockImplementation(async (_t, a) => ({
      lightningAddress: "a@b.c",
      pr: `ln-${a}`,
      successAction: null,
    }));
    const pay = (h: ReturnType<typeof paySetup>, amountSat = 40) =>
      h.c.payLightningAddress({ lnAddress: "a@b.c", amountSat, contact: null });
    const p1 = paySetup({ meltCashuInvoice: async () => fail(pend(40)) });
    eq(await pay(p1), { _tag: "Pending", pending: pend(40) });
    once(p1.l.meltCashuInvoice);
    const details = {
      lightningAddress: "a@b.c",
      lightningInvoice: "ln-40",
      meltQuoteId: "q1",
    };
    cw(p1.log, has({ details, method: "lightning_address", phase: "melt" }));
    const p2 = paySetup({
      balances: { [MINT]: 100 },
      meltCashuInvoice: async ({ invoice }) => {
        const n = Number(invoice.slice(3));
        return n + 3 > 100 ? insErr(n + 3, 100) : ok(meltRcpt(n));
      },
    });
    fetchLnurl.mockClear();
    mo(await pay(p2, 100), { _tag: "Paid", receipt: meltRcpt(97) });
    eq(
      fetchLnurl.mock.calls.map(([, a]) => a),
      [100, 99, 98, 97],
    );
    const rej = new L.MintRejected({
      mint: mUrl(MINT),
      code: null,
      detail: "off",
    });
    const p3 = paySetup({ meltCashuInvoice: async () => fail(rej) });
    eq(await pay(p3), {
      _tag: "Failed",
      detail: "Mint rejected the token: off",
    });
    once(p3.l.meltCashuInvoice);
    no(p3.log);
  });
  it("payContact orders send/enqueue/forget/log, handles enqueue fail & auth loss", async () => {
    const seq: string[] = [];
    const h = paySetup({
      lc: makeLc({
        forget: vi.fn(
          async (id: string) => (seq.push(`f:${id}`), ok(undefined)),
        ),
      }),
      sendCashuToken: async (a) => (
        seq.push(`s:${a.mint}:${a.amountSat}:${a.produceAs}`),
        ok(sendRcpt)
      ),
    });
    h.n.enqueueOutbox.mockImplementation(
      async (i) => (seq.push("e"), enqOk(i)),
    );
    h.log.mockImplementation(() => void seq.push("t"));
    const onSending = vi.fn();
    const r = await h.c.payContact(
      { amountSat: 600, contact: alice, memo: " lunch " },
      { onSending },
    );
    eq(r, {
      _tag: "Sent",
      receipt: sendRcpt,
      contactId: CID,
      queued: false,
      publishErrors: [],
    });
    eq(seq, [`s:${MINT}:600:pending`, "e", "f:s1", "t"]);
    cw(h.l.sendCashuToken, has({ memo: "lunch" }));
    cw(h.log, has({ note: "lunch", phase: "complete" }));
    once(h.n.sendPaymentNotice, onSending);
    const q = paySetup();
    q.n.enqueueOutbox.mockResolvedValue(Exit.fail(new LinkstrNotConfigured()));
    const qr = await q.c.payContact({ amountSat: 600, contact: alice });
    mo(qr, {
      _tag: "Sent",
      queued: true,
      publishErrors: ["LinkstrNotConfigured"],
    });
    no(q.lc.forget, q.n.sendPaymentNotice);
    for (const failRet of [false, true]) {
      let auth = true;
      const ret = vi.fn(async () => {
        throw new Error("down");
      });
      const a = paySetup({
        lc: failRet ? makeLc({ returnToWallet: ret }) : makeLc(),
        sendCashuToken: async () => ((auth = false), ok(sendRcpt)),
      });
      const res = await a.c.payContact({
        amountSat: 600,
        contact: alice,
        isPaymentAuthorized: () => auth,
      });
      eq(res, { _tag: "AuthorizationChanged" });
      cw(a.lc.returnToWallet, sendRcpt.operationId);
      no(a.lc.forget, a.n.enqueueOutbox, a.log);
    }
  });
  it("quotes and pays payment requests over Nostr, Lightning move, and POST", async () => {
    const s1 = paySetup();
    const adv = mkReq({
      mintUrls: [TGT],
      mintsAdvisory: true,
      outsideMintFee: 3,
    });
    const q = await s1.c.quotePaymentRequest(adv, 600);
    eq(q, { _tag: "Direct", amount: 600, fee: 7, mint: MINT, methodFee: 3 });
    assert(q._tag === "Direct");
    await payR(s1, adv, q);
    cw(s1.l.sendCashuToken, has({ amountSat: 603, includeRecipientFee: true }));
    const s2 = paySetup({
      balances: { [MINT]: 1_000, [FOR]: 650 },
      estimateAutoswapCashu: async (m) =>
        ok(swapEst(m, m.sourceMint === FOR ? 60 : 10)),
    });
    const q2 = await s2.c.quotePaymentRequest(mkReq({ mintUrls: [TGT] }), 600);
    eq(q2, {
      _tag: "Lightning",
      amount: 600,
      fee: 14,
      sourceMint: MINT,
      targetMint: TGT,
      addsMint: true,
      moveAmount: 604,
    });
    eq(
      s2.l.estimateAutoswapCashu.mock.calls.map(([m]) => m),
      [
        { sourceMint: FOR, targetMint: TGT, amountSat: 604 },
        { sourceMint: MINT, targetMint: TGT, amountSat: 604 },
      ],
    );
    const s3 = paySetup({ fetchMintInfo: async () => ok(mInfo(false)) });
    const lockReq = mkReq({
      mintUrls: [TGT],
      lockTo: L.parseP2pkPubkey(peerNpub),
    });
    eq(await s3.c.quotePaymentRequest(lockReq, 600), {
      _tag: "LockingUnsupported",
    });
    no(s3.l.estimateAutoswapCashu);
    const s = paySetup();
    const rep = "ab".repeat(32);
    const replyContext = {
      replyToId: rep,
      rootMessageId: rep,
      replyToContent: "creqA",
    };
    const r = await payR(s, mkReq(), dirQ, alice, { replyContext });
    eq(r, { _tag: "Paid", receipt: sendRcpt, contactId: CID, queued: false });
    cw(s.l.sendCashuToken, {
      amountSat: 600,
      memo: "coffee",
      mint: MINT,
      produceAs: "pending",
      lockTo: null,
      includeRecipientFee: true,
    });
    const [inp] = s.n.enqueueOutbox.mock.calls[0]!;
    assert(inp.op._tag === "chat.token");
    eq(inp.op.draft.to, peerPk);
    eq(inp.op.draft.recipientRelays, [relay]);
    eq(inp.op.draft.replyTo, rep);
    const pf = { id: proof.id, amount: 600, secret: proof.secret, C: proof.C };
    eq(JSON.parse(inp.op.draft.token), {
      id: "req-1",
      memo: "coffee",
      mint: MINT,
      unit: "sat",
      proofs: [pf],
    });
    cw(s.lc.forget, sendRcpt.operationId);
    once(s.n.sendPaymentNotice);
    const logD = { issuedToken: sendRcpt.tokenText, requestId: reqId };
    cw(
      s.log,
      has({ contactId: CID, details: logD, phase: "complete", status: "ok" }),
    );
    const seq: string[] = [];
    const lnReq = mkReq({ mintUrls: [TGT] });
    const m1 = paySetup({
      autoswapCashu: async (m) => (
        seq.push(`m:${m.sourceMint}>${m.targetMint}:${m.amountSat}`),
        ok(swapRcpt(m))
      ),
      sendCashuToken: async (a) => (
        seq.push(`s:${a.mint}:${a.amountSat}`),
        ok(sendRcpt)
      ),
    });
    mo(await payR(m1, lnReq, lnQ), { _tag: "Paid" });
    eq(seq, [`m:${FOR}>${TGT}:602`, `s:${TGT}:600`]);
    cw(m1.log, has({ fee: 4, status: "ok" }));
    const m2 = paySetup({ sendCashuToken: async () => insErr(600, 10) });
    const r2 = await payR(m2, lnReq, lnQ);
    eq(r2, {
      _tag: "Failed",
      detail: "Insufficient funds (need 600, have 10)",
      insufficient: true,
      movedTo: TGT,
    });
    no(m2.n.enqueueOutbox);
    let auth = true;
    const m3 = paySetup({
      autoswapCashu: async (m) => ((auth = false), ok(swapRcpt(m))),
    });
    const r3 = await payR(m3, lnReq, lnQ, alice, {
      isPaymentAuthorized: () => auth,
    });
    mo(r3, { _tag: "Failed", movedTo: TGT });
    cw(m3.lc.returnToWallet, sendRcpt.operationId);
    const post = vi.fn<typeof fetch>(
      async () => new Response(null, { status: 200 }),
    );
    vi.stubGlobal("fetch", post);
    const p1 = paySetup();
    const pr1 = await payR(p1, postReq, dirQ, null);
    eq(pr1, {
      _tag: "Paid",
      receipt: sendRcpt,
      contactId: null,
      queued: false,
    });
    expect(post.mock.calls[0]![0]).toBe("https://shop.example/pay");
    mo(JSON.parse(String(post.mock.calls[0]![1]?.body)), {
      id: "req-1",
      mint: MINT,
    });
    cw(p1.lc.forget, sendRcpt.operationId);
    cw(p1.log, has({ phase: "complete" }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 500 })),
    );
    const p2 = paySetup();
    const pr2 = await payR(p2, postReq, dirQ, null);
    eq(pr2, {
      _tag: "Failed",
      detail: "Payment request POST 500",
      insufficient: false,
      movedTo: null,
    });
    cw(p2.lc.returnToWallet, sendRcpt.operationId);
    vi.unstubAllGlobals();
    const p3 = paySetup();
    const payUrl = (u: string | null) =>
      payR(p3, { ...postReq, transportPostUrl: u }, dirQ, null);
    eq(await payUrl(null), { _tag: "NoTransport" });
    eq(await payUrl("http://shop.example/pay"), { _tag: "InsecureTransport" });
    no(p3.l.sendCashuToken);
  });
});
describe("tokens, moveFunds, paymentRequestPlan, opQueue, mintReachability", () => {
  it("tokens: restoreCandidates, recoverTokens incomplete, sendIssuedToken order & abort", async () => {
    const cands = W.restoreCandidates({
      allowTestMints: true,
      defaultMint: "https://kashu.me",
      isMintDeleted: () => true,
      knownMints: ["https://a.example", "https://kashu.me"],
      mainMintUrl: MAIN,
    });
    eq(cands, ["https://kashu.me", mUrl(MAIN)]);
    const tokSetup = (
      lc = makeLc(),
      ov: Partial<W.TokensDeps["linkshu"]> = {},
    ) => {
      const chat = makeChat("r1");
      const val = new L.ValidationReport({
        checkedProofs: 1,
        markedSpent: [],
        unavailableMints: [],
      });
      const l: W.TokensDeps["linkshu"] = {
        cashuTransferLifecycle: lc,
        checkAllCashuTokens: vi.fn(async () => val),
        checkCashuTransfer:
          vi.fn<W.TokensDeps["linkshu"]["checkCashuTransfer"]>(),
        readWalletBalances: vi.fn(async () =>
          Tst.walletBalancesOf({ [MINT]: 100 }),
        ),
        reclaimCashuTokens: vi.fn(async () => ({
          restore: null,
          reclaim: recRpt(),
        })),
        restoreCashuTokens: vi.fn(async () => ({
          restore: resRpt(),
          reclaim: recRpt(),
        })),
        sendCashuToken: vi.fn<W.TokensDeps["linkshu"]["sendCashuToken"]>(),
        ...ov,
      };
      const n = makeLinkstr();
      const log = vi.fn<W.TokensDeps["logPaymentEvent"]>();
      const c = W.makeTokensCommands({
        allowTestMints: true,
        chat,
        defaultMint: MINT,
        currentNsec: myNsec,
        isOnline: () => true,
        linkshu: l,
        linkstr: n,
        logPaymentEvent: log,
        mintReachability: W.makeMintReachability(),
        ops: W.makeWalletOps(() => {}),
      });
      return { c, n, log, chat };
    };
    const r = tokSetup(makeLc(), {
      restoreCashuTokens: async () => ({
        restore: resRpt([mUrl(MAIN)]),
        reclaim: recRpt(0),
      }),
    });
    const rec = await r.c.recoverTokens({
      mode: "missing",
      mints: [mUrl(MINT)],
      onProgress: () => {},
      recoverEnvelopes: async () => {},
    });
    mo(rec, { _tag: "Restored", incomplete: true });
    const tr = dec(L.TokenTransfer)(
      Tst.createTransferFixture({
        id: "i1",
        amount: 21,
        mint: MINT,
        tokenText: Tst.buildCashuToken({ amounts: [21], mint: MINT }),
      }),
    );
    const contact = { id: CID, npub: peerNpub };
    const ord: string[] = [];
    const s1 = tokSetup(
      makeLc({
        forget: vi.fn(async () => (ord.push("forget"), ok(undefined))),
      }),
    );
    s1.n.enqueueOutbox.mockImplementationOnce(
      async (i) => (ord.push("enq"), enqOk(i)),
    );
    const sent = await s1.c.sendIssuedToken({
      transfer: tr,
      contact,
      onClosed: () => ord.push("closed"),
    });
    eq(sent, { _tag: "Sent" });
    eq(ord, ["forget", "closed", "enq"]);
    cw(s1.chat.updateLocalNostrMessage, "r1", has({ createdAtSec: sentAt }));
    once(s1.n.sendPaymentNotice);
    cw(s1.log, has({ phase: "complete" }));
    const nf = new L.OperationNotFound({ operationId: opId("x") });
    const s2 = tokSetup(makeLc({ forget: vi.fn(async () => fail(nf)) }));
    mo(await s2.c.sendIssuedToken({ transfer: tr, contact }), {
      _tag: "NotClosed",
    });
    no(s2.n.enqueueOutbox);
  });
  it("moveFunds: spelling, remember, ClaimPending, meltToDefault, cap/re-ask/dedupe", async () => {
    const FOR_C = "https://Foreign.Example";
    type ML = Pick<
      LinkshuCommands,
      | "autoswapCashu"
      | "estimateAutoswapCashu"
      | "readWalletBalances"
      | "resolveAutoswapSource"
    >;
    const mvSetup = ({
      balances = { [MAIN]: 10, [FOR_C]: 80 },
      defaultMint = MAIN,
      autoswapCashu = async (m: Parameters<ML["autoswapCashu"]>[0]) =>
        ok(Tst.autoswapReceiptOf(m)),
      resolveAutoswapSource = async (m: string) => (m === FOR ? FOR_C : m),
    }: {
      balances?: Record<string, number>;
      defaultMint?: string | null;
      autoswapCashu?: ML["autoswapCashu"];
      resolveAutoswapSource?: ML["resolveAutoswapSource"];
    } = {}) => {
      const l = {
        autoswapCashu: vi.fn(autoswapCashu),
        estimateAutoswapCashu: vi.fn<ML["estimateAutoswapCashu"]>(async (m) =>
          ok(Tst.autoswapEstimateOf(m)),
        ),
        readWalletBalances: vi.fn(async () => Tst.walletBalancesOf(balances)),
        resolveAutoswapSource: vi.fn(resolveAutoswapSource),
      };
      const remember = vi.fn();
      const c = W.makeMoveFundsCommands({
        allowTestMints: true,
        defaultMint,
        linkshu: l,
        mainMintUrl: MAIN,
        ops: W.makeWalletOps(() => {}),
        rememberSeenMint: remember,
      });
      return { c, l, remember };
    };
    const move = { sourceMint: FOR_C, targetMint: MAIN };
    const sweep: W.ConfirmedMintMove = {
      sourceMint: FOR,
      targetMint: MAIN,
      sourceBalance: 80,
      maxFromSource: 80,
    };
    const offer: W.ConfirmedMintMove = { ...sweep, targetBalance: 10 };
    const res = vi
      .fn<ML["resolveAutoswapSource"]>()
      .mockResolvedValueOnce("https://Mint.Example.com")
      .mockResolvedValueOnce("https://MINT.example.com");
    const s1 = mvSetup({ resolveAutoswapSource: res });
    const est = await s1.c.estimateMintMove({
      sourceMint: "https://mint.example.com",
      targetMint: MAIN,
    });
    assert(est._tag === "Estimated");
    await s1.c.moveMintFunds({
      sourceMint: est.estimate.sourceMint,
      targetMint: MAIN,
    });
    once(s1.l.resolveAutoswapSource);
    cw(s1.l.autoswapCashu, {
      sourceMint: "https://Mint.Example.com",
      targetMint: MAIN,
    });
    const s2 = mvSetup();
    const onStarted = vi.fn();
    const r2 = await s2.c.moveMintFunds(move, { onStarted });
    eq(r2, { _tag: "Moved", receipt: Tst.autoswapReceiptOf(move) });
    once(onStarted);
    cw(s2.remember, MAIN);
    const pf = new L.PaymentFailed({
      mint: mUrl(MAIN),
      quoteId: qId("q"),
      detail: null,
    });
    const s3 = mvSetup({ autoswapCashu: async () => fail(pf) });
    eq(await s3.c.moveMintFunds(move), { _tag: "ClaimPending" });
    const s4 = mvSetup();
    eq(await s4.c.meltToDefaultMint(), {
      _tag: "Moved",
      movedAmount: 50,
      targetMint: MAIN,
    });
    cw(s4.l.autoswapCashu, move);
    const c1 = mvSetup({
      autoswapCashu: async (m) =>
        ok(
          Tst.autoswapReceiptOf({
            ...m,
            movedAmount: Math.min(100, m.maxFromSourceSat ?? 100),
          }),
        ),
    });
    mo(await c1.c.moveConfirmedMintFunds(sweep), {
      _tag: "Moved",
      receipt: { movedAmount: 80 },
    });
    const c2 = mvSetup({ autoswapCashu: async () => insErr(29, 28, FOR_C) });
    const r2c = await c2.c.moveConfirmedMintFunds({
      ...sweep,
      amountSat: 25,
      maxFromSource: 28,
    });
    mo(r2c, { _tag: "Changed" });
    cw(c2.l.autoswapCashu, has({ amountSat: 25, maxFromSourceSat: 28 }));
    const c3 = mvSetup({ balances: { [FOR_C]: 79 } });
    const s3On = vi.fn();
    const r3c = await c3.c.moveConfirmedMintFunds(sweep, { onStarted: s3On });
    eq(r3c, {
      _tag: "Changed",
      balances: Tst.walletBalancesOf({ [FOR_C]: 79 }),
    });
    no(s3On, c3.l.autoswapCashu);
    const c4 = mvSetup({ defaultMint: "https://other.example" });
    mo(await c4.c.moveConfirmedMintFunds(offer), { _tag: "Changed" });
    no(c4.l.autoswapCashu);
    const c5 = mvSetup();
    const both = await Promise.all([
      c5.c.moveConfirmedMintFunds(offer),
      c5.c.moveConfirmedMintFunds(offer),
    ]);
    eq(both.map((o) => o._tag).sort(), ["Busy", "Moved"]);
    once(c5.l.autoswapCashu);
  });
  it("paymentRequestPlan, opQueue, mintReachability", async () => {
    const [D, O, T, U, TEST] = [
      "https://d.example",
      "https://o.example",
      "https://t.example",
      "https://u.example",
      "https://testnut.cashu.space",
    ];
    const plan = (
      b: Record<string, number>,
      o: Partial<W.PlanPaymentRequestMintArgs> = {},
    ) =>
      W.planPaymentRequestMint({
        amount: 100,
        acceptedMints: [],
        allowTestMints: false,
        balances: Tst.walletBalancesOf(b),
        defaultMint: D,
        mainMintUrl: MAIN,
        userMints: [D, O, T],
        ...o,
      });
    const dir = (mint: string, methodFee = 0) => ({
      _tag: "Direct",
      mint,
      methodFee,
    });
    const mv = (fromMint: string, toMint: string) => ({
      _tag: "NeedsMintMove",
      fromMint,
      toMint,
      amountSat: 100,
    });
    const ins = { _tag: "Insufficient" };
    const adv = { acceptedMints: [U], mintsAdvisory: true, outsideMintFee: 4 };
    const chk = (
      b: Record<string, number>,
      want: unknown,
      o: Partial<W.PlanPaymentRequestMintArgs> = {},
    ) => eq(plan(b, o), want);
    chk({ [D]: 500, [O]: 150 }, dir(O));
    chk({ [D]: 500, [O]: 50 }, dir(D));
    chk({ [D]: 500, "https://O.example": 150 }, dir("https://O.example"), {
      acceptedMints: [D, `${O}/`],
    });
    chk({ [D]: 500, [O]: 150 }, dir(D), { acceptedMints: [D] });
    chk({ [O]: 104 }, dir(O, 4), adv);
    chk({ [D]: 60, [O]: 80 }, mv(O, D), { acceptedMints: [D] });
    chk({ [D]: 60, [O]: 80 }, mv(O, D));
    chk({ [D]: 60, [O]: 80 }, ins, { acceptedMints: [U] });
    const lnRes = plan(
      { [D]: 500, [O]: 300, [T]: 20 },
      { acceptedMints: [U, T] },
    );
    eq(lnRes, {
      _tag: "Lightning",
      targetMint: T,
      addsMint: false,
      sources: [
        { mint: O, amount: 300 },
        { mint: D, amount: 500 },
      ],
    });
    chk({ [TEST]: 500 }, ins);
    chk({ [D]: 500 }, ins, { acceptedMints: [TEST] });
    chk({ [TEST]: 500 }, dir(TEST), {
      acceptedMints: [TEST],
      allowTestMints: true,
    });
    const feePlan = plan(
      { [O]: 100, [D]: 10_000 },
      { acceptedMints: [O], sendFee: (m) => (m === O ? 1 : 0) },
    );
    mo(feePlan, { _tag: "Lightning", targetMint: O });
    mo(plan({ [O]: 103 }, adv), { _tag: "Lightning", targetMint: U });
    eq(
      [null, 0, 100, 1000].map((p) => W.sendFeeAllowance(p, 100)),
      [0, 0, 2, 16],
    );
    const gate = <A>(v: A) => {
      let open = () => {};
      const p = new Promise<A>((r) => (open = () => r(v)));
      return { open, task: () => p };
    };
    const tick = () => new Promise((r) => setTimeout(r));
    const held: Promise<void>[] = [];
    const ops = W.makeWalletOps(
      () => {},
      (w) => held.push(w),
    );
    const ord: string[] = [];
    const rx = gate("rx");
    const f = ops.runQueuedTask(async () => (ord.push("1"), rx.task()));
    const s = ops.runQueuedTask(async () => (ord.push("2"), "s2"), {
      background: true,
    });
    await Promise.resolve();
    const pay = await ops.runExclusiveTask(async () => "paid");
    await tick();
    expect(held).toHaveLength(2);
    let allHeld = false;
    void Promise.all(held).then(() => (allHeld = true));
    await Promise.resolve();
    expect(allHeld).toBe(false);
    rx.open();
    eq(await Promise.all([f, s]), ["rx", "s2"]);
    await Promise.all(held);
    expect(allHeld).toBe(true);
    eq(ord, ["1", "2"]);
    eq(pay, Option.none());
    const err = new Error("down");
    await expect(ops.runExclusiveTask(() => Promise.reject(err))).rejects.toBe(
      err,
    );
    await expect(ops.runQueuedTask(() => Promise.reject(err))).rejects.toBe(
      err,
    );
    eq(await ops.runExclusiveTask(async () => "ok"), Option.some("ok"));
    let grant: () => void = () => {
      throw new Error("pending");
    };
    let rel = 0;
    const started: string[] = [];
    const changes: boolean[] = [];
    const gOps = W.makeWalletOps(
      (r) => changes.push(r),
      () => {},
      () =>
        new Promise<() => void>((res) => (grant = () => res(() => (rel += 1)))),
    );
    const gq = gOps.runQueuedTask(async () => (started.push("q"), "ok"));
    await tick();
    eq(started, []);
    grant();
    eq(await gq, "ok");
    eq(rel, 1);
    const rej = W.makeWalletOps(
      (r) => changes.push(r),
      () => {},
      () => Promise.reject(new Error("wipe")),
    );
    await expect(
      rej.runExclusiveTask(async () => (started.push("x"), "no")),
    ).rejects.toThrow("wipe");
    eq(started, ["q"]);
    expect(changes.at(-1)).toBe(false);
    const [dead, live] = [
      mUrl("https://dead.example"),
      mUrl("https://live.example"),
    ];
    const ans = (bad: L.MintUrl[]) => async (m: L.MintUrl) =>
      bad.includes(m) ? "unreachable" : "answered";
    const isBad = (o: string) => o === "unreachable";
    const r1 = W.makeMintReachability();
    const fn1 = vi.fn(ans([dead]));
    const a1 = await W.attemptAtMints([dead, live], r1, () => true, fn1, isBad);
    eq(a1, { mint: live, outcome: "answered" });
    eq(
      fn1.mock.calls.map(([m]) => m),
      [dead, live],
    );
    fn1.mockClear();
    await W.attemptAtMints([dead, live], r1, () => true, fn1, isBad);
    eq(
      fn1.mock.calls.map(([m]) => m),
      [live],
    );
    const r2 = W.makeMintReachability();
    const fn2 = vi.fn(ans([dead, live]));
    const a2 = await W.attemptAtMints(
      [dead, live],
      r2,
      () => false,
      fn2,
      isBad,
    );
    eq(a2, { mint: dead, outcome: "unreachable" });
    once(fn2);
    eq(r2.rank([dead, live]), [dead, live]);
  });
});
