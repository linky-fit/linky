import * as L from "@linky-fit/linkshu";
import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import * as N from "@linky-fit/linkstr";
import { LinkstrNotConfigured } from "@linky-fit/linkstr-react";
import { createIdFromString } from "@linky-fit/linksync";
import { Exit, Option, Result, Schema } from "effect";
import { getPublicKey, nip19 } from "nostr-tools";
import { afterEach, assert, describe, expect, it, vi } from "vitest";
import type { CashuPaymentRequestMessageInfo as ReqInfo } from "../../lib/paymentRequestMessage";
import { NO_WRITE } from "../../lib/storeWrite";
import { buildCashuToken } from "../../testing/cashuToken";
import { makeLightningInvoice as mkInv } from "../../testing/lightningInvoice";
import { createSecretKey } from "../../testing/nostrKeys";
import {
  autoswapEstimateOf,
  autoswapReceiptOf,
  walletBalancesOf,
} from "../../testing/walletFakes";
import type {
  CashuTransferLifecycle,
  LinkshuCommands,
} from "../linkshu/commands";
import { attemptAtMints, makeMintReachability } from "./mintReachability";
import { makeMoveFundsCommands, type ConfirmedMintMove } from "./moveFunds";
import { makeWalletOps } from "./opQueue";
import {
  planPaymentRequestMint,
  sendFeeAllowance,
  type PlanPaymentRequestMintArgs,
} from "./paymentRequestPlan";
import {
  makePaymentsCommands,
  type PaymentRequestQuote as PRQ,
  type PaymentsDeps,
} from "./payments";
import {
  makeTokensCommands,
  restoreCandidates,
  type TokensDeps,
} from "./tokens";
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
vi.mock("../../lib/lnurlPay", () => ({
  makeLnurlInvoiceFetcher: () => fetchLnurl,
  inferLightningAddressFromLnurlTarget: (t: string) =>
    t.includes("@") ? t : null,
}));
const MAIN = "https://cashu.cz";
const MINT = "https://mint.example";
const FOREIGN = "https://foreign.example";
const TARGET = "https://target.example";
const CID = createIdFromString<"Contact">("contact");
const myNpub = nip19.npubEncode(getPublicKey(createSecretKey(1)));
const myNsec = nip19.nsecEncode(createSecretKey(1));
const peerPk = N.Pubkey.make(getPublicKey(createSecretKey(2)));
const peerNpub = nip19.npubEncode(peerPk);
const sentAt = N.UnixSeconds.make(1_730_000_000);
const fb = N.ClientId.make("fb");
const amt = L.Amount.make;
const nneg = L.NonNegativeAmount.make;
const mUrl = L.MintUrl.make;
const qId = L.QuoteId.make;
const opId = L.OperationId.make;
const ok = Result.succeed;
const fail = Result.fail;
const dec = Schema.decodeUnknownSync;
const has = (o: Record<string, unknown>) => expect.objectContaining(o);
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const mo = (a: unknown, b: Record<string, unknown>) =>
  expect(a).toMatchObject(b);
const proof = dec(L.Proof)({
  id: "00ad268c4d1f5826",
  amount: 600,
  secret: "ps",
  C: `02${"ab".repeat(32)}`,
});
const sendRcpt = new L.SendReceipt({
  operationId: opId("s1"),
  tokenText: L.TokenText.make(buildCashuToken({ amounts: [600], mint: MINT })),
  proofs: [proof],
  mint: mUrl(MINT),
  unit: L.CurrencyUnit.make("sat"),
  amount: amt(600),
  lockTo: null,
  changeAmount: nneg(400),
  feePaid: nneg(0),
});
const meltRcpt = (p: number) =>
  new L.MeltReceipt({
    mint: mUrl(MINT),
    quoteId: qId("q1"),
    paidAmount: amt(p),
    feeReserve: nneg(2),
    feePaid: nneg(1),
    changeAmount: nneg(1),
    swapFee: nneg(1),
  });
const meltCost = (a: number, r: number, i: number) =>
  new L.MeltCost({
    quote: new L.MeltQuote({
      quoteId: qId("q1"),
      mint: mUrl(MINT),
      amount: amt(a),
      feeReserve: nneg(r),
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
const mInfo = (supportsP2pk = true) =>
  new L.MintInfo({
    url: mUrl(TARGET),
    name: null,
    inputFeePpk: 100,
    supportsMpp: false,
    supportsP2pk,
    isFakeLightning: false,
    iconUrl: null,
  });
type SwIn = { sourceMint: string; targetMint: string; amountSat?: number };
const swapEst = (m: SwIn, f: number) =>
  new L.AutoswapEstimate({
    sourceMint: mUrl(m.sourceMint),
    targetMint: mUrl(m.targetMint),
    amount: amt(m.amountSat ?? 1),
    lightningFeeReserve: nneg(f),
    inputFee: nneg(0),
    totalFromSource: amt((m.amountSat ?? 1) + f),
  });
const swapRcpt = (m: SwIn) =>
  new L.AutoswapReceipt({
    sourceMint: mUrl(m.sourceMint),
    targetMint: mUrl(m.targetMint),
    movedAmount: amt(m.amountSat ?? 1),
    feePaid: nneg(4),
    operationId: opId("m1"),
  });
const reclaimRpt = (a = 12) =>
  new L.ReclaimReport({
    reclaimedAmount: nneg(a),
    reclaimedProofs: [L.ProofId.make("p1")],
    spentProofs: [],
    unresolvedProofs: [],
  });
const restoreRpt = (unavailableMints: L.MintUrl[] = []) =>
  new L.RestoreReport({
    restoredAmount: nneg(0),
    restoredProofs: 0,
    scannedMints: [],
    unavailableMints,
  });
const makeLc = (
  o: Partial<CashuTransferLifecycle> = {},
): CashuTransferLifecycle => ({
  reclaim: vi.fn(async () => reclaimRpt()),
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
type EnqIn = Parameters<PaymentsDeps["linkstr"]["enqueueOutbox"]>[0];
const enqOk = (i: EnqIn) =>
  Exit.succeed(
    new N.EnqueueReceipt({
      jobId: N.OutboxJobId.make("j1"),
      ref: i.ref,
      rumorId: N.RumorId.make("12".repeat(32)),
      clientId: i.op.draft.clientId ?? fb,
      sentAt,
    }),
  );
const makeLinkstr = () => ({
  enqueueOutbox: vi.fn<PaymentsDeps["linkstr"]["enqueueOutbox"]>(async (i) =>
    enqOk(i),
  ),
  sendPaymentNotice: vi.fn<PaymentsDeps["linkstr"]["sendPaymentNotice"]>(
    async (d) =>
      Exit.succeed(
        new N.PaymentNoticeReceipt({
          rumorId: N.RumorId.make("34".repeat(32)),
          clientId: d.clientId ?? fb,
          sentAt,
          recipientCopy: new N.WrapDelivery({
            wrapId: N.WrapId.make("cc".repeat(32)),
            acceptedBy: [N.RelayUrl.make("wss://relay.example")],
            rejectedBy: [],
          }),
        }),
      ),
  ),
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
} & Partial<PaymentsDeps["linkshu"]> = {}) => {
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
    readWalletBalances: vi.fn(async () => walletBalancesOf(balances)),
    sendCashuToken: vi.fn(ov.sendCashuToken ?? (async () => ok(sendRcpt))),
  };
  const n = makeLinkstr();
  const log = vi.fn<PaymentsDeps["logPaymentEvent"]>();
  const c = makePaymentsCommands({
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
    chat: {
      appendLocalNostrMessage: vi.fn(() => ({ id: "m1", written: NO_WRITE })),
      updateLocalNostrMessage: vi.fn(() => NO_WRITE),
      latestMessages: () => [],
    },
    mintFeePpk: () => 100,
    mintReachability: makeMintReachability(),
    ops: makeWalletOps(() => {}),
    userMints: () => [MINT, FOREIGN],
  });
  return { c, l, n, log, lc };
};
const alice = { id: CID, name: "Alice", npub: peerNpub };
const qFor = {
  _tag: "Quoted" as const,
  amount: 40,
  fee: 3,
  mint: mUrl(FOREIGN),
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
const dirQ: PRQ = {
  _tag: "Direct",
  amount: 600,
  fee: 1,
  mint: mUrl(MINT),
  methodFee: 0,
};
const lnQ: PRQ = {
  _tag: "Lightning",
  amount: 600,
  fee: 10,
  sourceMint: mUrl(FOREIGN),
  targetMint: TARGET,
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
  quote: PRQ,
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
    const inv0 = mkInv("");
    eq(await s.c.quoteLightningInvoice(inv0, 40), {
      _tag: "Quoted",
      amount: 40,
      fee: 3,
      mint: MINT,
      quoteId: "q1",
      maxTotal: 43,
    });
    expect(s.l.quoteCashuMelt).toHaveBeenCalledWith({
      invoice: inv0,
      mint: MINT,
      amountSat: 40,
    });
    const inv1 = mkInv("400n");
    await s.c.quoteLightningInvoice(inv1, 7);
    expect(s.l.quoteCashuMelt).toHaveBeenLastCalledWith({
      invoice: inv1,
      mint: MINT,
    });
    const both = { [MINT]: 1_000, [FOREIGN]: 1_000 };
    const s2 = paySetup({ balances: both });
    await s2.c.payLightningInvoice("ln1", { quote: qFor });
    expect(s2.l.meltCashuInvoice).toHaveBeenCalledWith({
      invoice: "ln1",
      mint: FOREIGN,
      confirmed: { quoteId: "q1", maxTotal: 43 },
    });
    const s3 = paySetup({
      balances: both,
      meltCashuInvoice: async ({ mint }) =>
        mint === FOREIGN
          ? fail(new L.MintUnreachable({ mint: mUrl(FOREIGN), detail: "down" }))
          : ok(meltRcpt(40)),
    });
    eq(await s3.c.payLightningInvoice("ln1", { quote: qFor }), {
      _tag: "NetworkError",
    });
    eq(
      s3.l.meltCashuInvoice.mock.calls.map(([a]) => a.mint),
      [FOREIGN],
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
    expect(s4.l.meltCashuInvoice).toHaveBeenCalledOnce();
    expect(s4.log).toHaveBeenCalledWith(
      has({
        amount: 40,
        details: { lightningInvoice: "ln1", meltQuoteId: "q1" },
        phase: "melt",
        status: "ok",
      }),
    );
    const s5 = paySetup({ balances: { [MINT]: 1_500, [FOREIGN]: 1_000 } });
    eq(await s5.c.payLightningInvoice(mkInv()), {
      _tag: "NeedsMintMove",
      fromMint: FOREIGN,
      toMint: MINT,
      amountSat: 2_000,
    });
    expect(s5.l.meltCashuInvoice).not.toHaveBeenCalled();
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
    expect(p1.l.meltCashuInvoice).toHaveBeenCalledTimes(1);
    expect(p1.log).toHaveBeenCalledWith(
      has({
        details: {
          lightningAddress: "a@b.c",
          lightningInvoice: "ln-40",
          meltQuoteId: "q1",
        },
        method: "lightning_address",
        phase: "melt",
      }),
    );
    const p2 = paySetup({
      balances: { [MINT]: 100 },
      meltCashuInvoice: async ({ invoice }) => {
        const n = Number(invoice.slice(3));
        return n + 3 > 100
          ? fail(
              new L.InsufficientFunds({
                mint: mUrl(MINT),
                required: amt(n + 3),
                available: nneg(100),
              }),
            )
          : ok(meltRcpt(n));
      },
    });
    fetchLnurl.mockClear();
    mo(await pay(p2, 100), { _tag: "Paid", receipt: meltRcpt(97) });
    eq(
      fetchLnurl.mock.calls.map(([, a]) => a),
      [100, 99, 98, 97],
    );
    const p3 = paySetup({
      meltCashuInvoice: async () =>
        fail(
          new L.MintRejected({ mint: mUrl(MINT), code: null, detail: "off" }),
        ),
    });
    eq(await pay(p3), {
      _tag: "Failed",
      detail: "Mint rejected the token: off",
    });
    expect(p3.l.meltCashuInvoice).toHaveBeenCalledTimes(1);
    expect(p3.log).not.toHaveBeenCalled();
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
    eq(
      await h.c.payContact(
        { amountSat: 600, contact: alice, memo: " lunch " },
        { onSending },
      ),
      {
        _tag: "Sent",
        receipt: sendRcpt,
        contactId: CID,
        queued: false,
        publishErrors: [],
      },
    );
    eq(seq, [`s:${MINT}:600:pending`, "e", "f:s1", "t"]);
    expect(h.l.sendCashuToken).toHaveBeenCalledWith(has({ memo: "lunch" }));
    expect(h.log).toHaveBeenCalledWith(
      has({ note: "lunch", phase: "complete" }),
    );
    expect(h.n.sendPaymentNotice).toHaveBeenCalledOnce();
    expect(onSending).toHaveBeenCalledOnce();
    const q = paySetup();
    q.n.enqueueOutbox.mockResolvedValue(Exit.fail(new LinkstrNotConfigured()));
    mo(await q.c.payContact({ amountSat: 600, contact: alice }), {
      _tag: "Sent",
      queued: true,
      publishErrors: ["LinkstrNotConfigured"],
    });
    expect(q.lc.forget).not.toHaveBeenCalled();
    expect(q.n.sendPaymentNotice).not.toHaveBeenCalled();
    for (const failRet of [false, true]) {
      let auth = true;
      const a = paySetup({
        lc: failRet
          ? makeLc({
              returnToWallet: vi.fn(async () => {
                throw new Error("down");
              }),
            })
          : makeLc(),
        sendCashuToken: async () => ((auth = false), ok(sendRcpt)),
      });
      eq(
        await a.c.payContact({
          amountSat: 600,
          contact: alice,
          isPaymentAuthorized: () => auth,
        }),
        { _tag: "AuthorizationChanged" },
      );
      expect(a.lc.returnToWallet).toHaveBeenCalledWith(sendRcpt.operationId);
      expect(a.lc.forget).not.toHaveBeenCalled();
      expect(a.n.enqueueOutbox).not.toHaveBeenCalled();
      expect(a.log).not.toHaveBeenCalled();
    }
  });
  it("quotes and pays payment requests over Nostr, Lightning move, and POST", async () => {
    const s1 = paySetup();
    const adv = mkReq({
      mintUrls: [TARGET],
      mintsAdvisory: true,
      outsideMintFee: 3,
    });
    const q = await s1.c.quotePaymentRequest(adv, 600);
    eq(q, { _tag: "Direct", amount: 600, fee: 7, mint: MINT, methodFee: 3 });
    assert(q._tag === "Direct");
    await payR(s1, adv, q);
    expect(s1.l.sendCashuToken).toHaveBeenCalledWith(
      has({ amountSat: 603, includeRecipientFee: true }),
    );
    const s2 = paySetup({
      balances: { [MINT]: 1_000, [FOREIGN]: 650 },
      estimateAutoswapCashu: async (m) =>
        ok(swapEst(m, m.sourceMint === FOREIGN ? 60 : 10)),
    });
    eq(await s2.c.quotePaymentRequest(mkReq({ mintUrls: [TARGET] }), 600), {
      _tag: "Lightning",
      amount: 600,
      fee: 14,
      sourceMint: MINT,
      targetMint: TARGET,
      addsMint: true,
      moveAmount: 604,
    });
    eq(
      s2.l.estimateAutoswapCashu.mock.calls.map(([m]) => m),
      [
        { sourceMint: FOREIGN, targetMint: TARGET, amountSat: 604 },
        { sourceMint: MINT, targetMint: TARGET, amountSat: 604 },
      ],
    );
    const s3 = paySetup({ fetchMintInfo: async () => ok(mInfo(false)) });
    eq(
      await s3.c.quotePaymentRequest(
        mkReq({ mintUrls: [TARGET], lockTo: L.parseP2pkPubkey(peerNpub) }),
        600,
      ),
      { _tag: "LockingUnsupported" },
    );
    expect(s3.l.estimateAutoswapCashu).not.toHaveBeenCalled();
    const s = paySetup();
    const rep = "ab".repeat(32);
    eq(
      await payR(s, mkReq(), dirQ, alice, {
        replyContext: {
          replyToId: rep,
          rootMessageId: rep,
          replyToContent: "creqA",
        },
      }),
      { _tag: "Paid", receipt: sendRcpt, contactId: CID, queued: false },
    );
    expect(s.l.sendCashuToken).toHaveBeenCalledWith({
      amountSat: 600,
      memo: "coffee",
      mint: MINT,
      produceAs: "pending",
      lockTo: null,
      includeRecipientFee: true,
    });
    const [inp] = s.n.enqueueOutbox.mock.calls[0]!;
    assert(inp.op._tag === "chat.token");
    eq(
      [inp.op.draft.to, inp.op.draft.recipientRelays, inp.op.draft.replyTo],
      [peerPk, [relay], rep],
    );
    eq(JSON.parse(inp.op.draft.token), {
      id: "req-1",
      memo: "coffee",
      mint: MINT,
      unit: "sat",
      proofs: [{ id: proof.id, amount: 600, secret: proof.secret, C: proof.C }],
    });
    expect(s.lc.forget).toHaveBeenCalledWith(sendRcpt.operationId);
    expect(s.n.sendPaymentNotice).toHaveBeenCalledOnce();
    expect(s.log).toHaveBeenCalledWith(
      has({
        contactId: CID,
        details: { issuedToken: sendRcpt.tokenText, requestId: reqId },
        phase: "complete",
        status: "ok",
      }),
    );
    const seq: string[] = [];
    const lnReq = mkReq({ mintUrls: [TARGET] });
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
    eq(seq, [`m:${FOREIGN}>${TARGET}:602`, `s:${TARGET}:600`]);
    expect(m1.log).toHaveBeenCalledWith(has({ fee: 4, status: "ok" }));
    const m2 = paySetup({
      sendCashuToken: async () =>
        fail(
          new L.InsufficientFunds({
            mint: mUrl(MINT),
            required: amt(600),
            available: nneg(10),
          }),
        ),
    });
    eq(await payR(m2, lnReq, lnQ), {
      _tag: "Failed",
      detail: "Insufficient funds (need 600, have 10)",
      insufficient: true,
      movedTo: TARGET,
    });
    expect(m2.n.enqueueOutbox).not.toHaveBeenCalled();
    let auth = true;
    const m3 = paySetup({
      autoswapCashu: async (m) => ((auth = false), ok(swapRcpt(m))),
    });
    mo(await payR(m3, lnReq, lnQ, alice, { isPaymentAuthorized: () => auth }), {
      _tag: "Failed",
      movedTo: TARGET,
    });
    expect(m3.lc.returnToWallet).toHaveBeenCalledWith(sendRcpt.operationId);
    const post = vi.fn<typeof fetch>(
      async () => new Response(null, { status: 200 }),
    );
    vi.stubGlobal("fetch", post);
    const p1 = paySetup();
    eq(await payR(p1, postReq, dirQ, null), {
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
    expect(p1.lc.forget).toHaveBeenCalledWith(sendRcpt.operationId);
    expect(p1.log).toHaveBeenCalledWith(has({ phase: "complete" }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 500 })),
    );
    const p2 = paySetup();
    eq(await payR(p2, postReq, dirQ, null), {
      _tag: "Failed",
      detail: "Payment request POST 500",
      insufficient: false,
      movedTo: null,
    });
    expect(p2.lc.returnToWallet).toHaveBeenCalledWith(sendRcpt.operationId);
    vi.unstubAllGlobals();
    const p3 = paySetup();
    const payUrl = (u: string | null) =>
      payR(p3, { ...postReq, transportPostUrl: u }, dirQ, null);
    eq(await payUrl(null), { _tag: "NoTransport" });
    eq(await payUrl("http://shop.example/pay"), { _tag: "InsecureTransport" });
    expect(p3.l.sendCashuToken).not.toHaveBeenCalled();
  });
});
describe("tokens, moveFunds, paymentRequestPlan, opQueue, mintReachability", () => {
  it("tokens: restoreCandidates, recoverTokens incomplete, sendIssuedToken order & abort", async () => {
    eq(
      restoreCandidates({
        allowTestMints: true,
        defaultMint: "https://kashu.me",
        isMintDeleted: () => true,
        knownMints: ["https://a.example", "https://kashu.me"],
        mainMintUrl: MAIN,
      }),
      ["https://kashu.me", mUrl(MAIN)],
    );
    const tokSetup = (
      lc = makeLc(),
      ov: Partial<TokensDeps["linkshu"]> = {},
    ) => {
      const chat: TokensDeps["chat"] = {
        appendLocalNostrMessage: vi.fn(() => ({ id: "r1", written: NO_WRITE })),
        updateLocalNostrMessage: vi.fn(() => NO_WRITE),
      };
      const l: TokensDeps["linkshu"] = {
        cashuTransferLifecycle: lc,
        checkAllCashuTokens: vi.fn(
          async () =>
            new L.ValidationReport({
              checkedProofs: 1,
              markedSpent: [],
              unavailableMints: [],
            }),
        ),
        checkCashuTransfer:
          vi.fn<TokensDeps["linkshu"]["checkCashuTransfer"]>(),
        readWalletBalances: vi.fn(async () =>
          walletBalancesOf({ [MINT]: 100 }),
        ),
        reclaimCashuTokens: vi.fn(async () => ({
          restore: null,
          reclaim: reclaimRpt(),
        })),
        restoreCashuTokens: vi.fn(async () => ({
          restore: restoreRpt(),
          reclaim: reclaimRpt(),
        })),
        sendCashuToken: vi.fn<TokensDeps["linkshu"]["sendCashuToken"]>(),
        ...ov,
      };
      const n = makeLinkstr();
      const log = vi.fn<TokensDeps["logPaymentEvent"]>();
      const c = makeTokensCommands({
        allowTestMints: true,
        chat,
        defaultMint: MINT,
        currentNsec: myNsec,
        isOnline: () => true,
        linkshu: l,
        linkstr: n,
        logPaymentEvent: log,
        mintReachability: makeMintReachability(),
        ops: makeWalletOps(() => {}),
      });
      return { c, n, log, chat };
    };
    const r = tokSetup(makeLc(), {
      restoreCashuTokens: async () => ({
        restore: restoreRpt([mUrl(MAIN)]),
        reclaim: reclaimRpt(0),
      }),
    });
    mo(
      await r.c.recoverTokens({
        mode: "missing",
        mints: [mUrl(MINT)],
        onProgress: () => {},
        recoverEnvelopes: async () => {},
      }),
      { _tag: "Restored", incomplete: true },
    );
    const tr = dec(L.TokenTransfer)({
      id: "i1",
      kind: "send",
      status: "issued",
      tokenText: buildCashuToken({ amounts: [21], mint: MINT }),
      amount: 21,
      mint: MINT,
      unit: "sat",
      error: null,
      createdAt: 1,
    });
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
    eq(
      await s1.c.sendIssuedToken({
        transfer: tr,
        contact,
        onClosed: () => ord.push("closed"),
      }),
      { _tag: "Sent" },
    );
    eq(ord, ["forget", "closed", "enq"]);
    expect(s1.chat.updateLocalNostrMessage).toHaveBeenCalledWith(
      "r1",
      has({ createdAtSec: sentAt }),
    );
    expect(s1.n.sendPaymentNotice).toHaveBeenCalledOnce();
    expect(s1.log).toHaveBeenCalledWith(has({ phase: "complete" }));
    const s2 = tokSetup(
      makeLc({
        forget: vi.fn(async () =>
          fail(new L.OperationNotFound({ operationId: opId("x") })),
        ),
      }),
    );
    mo(await s2.c.sendIssuedToken({ transfer: tr, contact }), {
      _tag: "NotClosed",
    });
    expect(s2.n.enqueueOutbox).not.toHaveBeenCalled();
  });
  it("moveFunds: spelling, remember, ClaimPending, meltToDefault, cap/re-ask/dedupe", async () => {
    const FOR = "https://Foreign.Example";
    type ML = Pick<
      LinkshuCommands,
      | "autoswapCashu"
      | "estimateAutoswapCashu"
      | "readWalletBalances"
      | "resolveAutoswapSource"
    >;
    const mvSetup = ({
      balances = { [MAIN]: 10, [FOR]: 80 },
      defaultMint = MAIN,
      autoswapCashu = async (m: Parameters<ML["autoswapCashu"]>[0]) =>
        ok(autoswapReceiptOf(m)),
      resolveAutoswapSource = async (m: string) => (m === FOREIGN ? FOR : m),
    }: {
      balances?: Record<string, number>;
      defaultMint?: string | null;
      autoswapCashu?: ML["autoswapCashu"];
      resolveAutoswapSource?: ML["resolveAutoswapSource"];
    } = {}) => {
      const l = {
        autoswapCashu: vi.fn(autoswapCashu),
        estimateAutoswapCashu: vi.fn<ML["estimateAutoswapCashu"]>(async (m) =>
          ok(autoswapEstimateOf(m)),
        ),
        readWalletBalances: vi.fn(async () => walletBalancesOf(balances)),
        resolveAutoswapSource: vi.fn(resolveAutoswapSource),
      };
      const remember = vi.fn();
      const c = makeMoveFundsCommands({
        allowTestMints: true,
        defaultMint,
        linkshu: l,
        mainMintUrl: MAIN,
        ops: makeWalletOps(() => {}),
        rememberSeenMint: remember,
      });
      return { c, l, remember };
    };
    const move = { sourceMint: FOR, targetMint: MAIN };
    const sweep: ConfirmedMintMove = {
      sourceMint: FOREIGN,
      targetMint: MAIN,
      sourceBalance: 80,
      maxFromSource: 80,
    };
    const offer: ConfirmedMintMove = { ...sweep, targetBalance: 10 };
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
    expect(s1.l.resolveAutoswapSource).toHaveBeenCalledTimes(1);
    expect(s1.l.autoswapCashu).toHaveBeenCalledWith({
      sourceMint: "https://Mint.Example.com",
      targetMint: MAIN,
    });
    const s2 = mvSetup();
    const onStarted = vi.fn();
    eq(await s2.c.moveMintFunds(move, { onStarted }), {
      _tag: "Moved",
      receipt: autoswapReceiptOf(move),
    });
    expect(onStarted).toHaveBeenCalledTimes(1);
    expect(s2.remember).toHaveBeenCalledWith(MAIN);
    const s3 = mvSetup({
      autoswapCashu: async () =>
        fail(
          new L.PaymentFailed({
            mint: mUrl(MAIN),
            quoteId: qId("q"),
            detail: null,
          }),
        ),
    });
    eq(await s3.c.moveMintFunds(move), { _tag: "ClaimPending" });
    const s4 = mvSetup();
    eq(await s4.c.meltToDefaultMint(), {
      _tag: "Moved",
      movedAmount: 50,
      targetMint: MAIN,
    });
    expect(s4.l.autoswapCashu).toHaveBeenCalledWith(move);
    const c1 = mvSetup({
      autoswapCashu: async (m) =>
        ok(
          autoswapReceiptOf({
            ...m,
            movedAmount: Math.min(100, m.maxFromSourceSat ?? 100),
          }),
        ),
    });
    mo(await c1.c.moveConfirmedMintFunds(sweep), {
      _tag: "Moved",
      receipt: { movedAmount: 80 },
    });
    const c2 = mvSetup({
      autoswapCashu: async () =>
        fail(
          new L.InsufficientFunds({
            mint: mUrl(FOR),
            required: amt(29),
            available: nneg(28),
          }),
        ),
    });
    mo(
      await c2.c.moveConfirmedMintFunds({
        ...sweep,
        amountSat: 25,
        maxFromSource: 28,
      }),
      { _tag: "Changed" },
    );
    expect(c2.l.autoswapCashu).toHaveBeenCalledWith(
      has({ amountSat: 25, maxFromSourceSat: 28 }),
    );
    const c3 = mvSetup({ balances: { [FOR]: 79 } });
    const s3On = vi.fn();
    eq(await c3.c.moveConfirmedMintFunds(sweep, { onStarted: s3On }), {
      _tag: "Changed",
      balances: walletBalancesOf({ [FOR]: 79 }),
    });
    expect(s3On).not.toHaveBeenCalled();
    expect(c3.l.autoswapCashu).not.toHaveBeenCalled();
    const c4 = mvSetup({ defaultMint: "https://other.example" });
    mo(await c4.c.moveConfirmedMintFunds(offer), { _tag: "Changed" });
    expect(c4.l.autoswapCashu).not.toHaveBeenCalled();
    const c5 = mvSetup();
    const both = await Promise.all([
      c5.c.moveConfirmedMintFunds(offer),
      c5.c.moveConfirmedMintFunds(offer),
    ]);
    eq(both.map((o) => o._tag).sort(), ["Busy", "Moved"]);
    expect(c5.l.autoswapCashu).toHaveBeenCalledTimes(1);
  });
  it("paymentRequestPlan, opQueue, mintReachability", async () => {
    const D = "https://d.example",
      O = "https://o.example",
      T = "https://t.example",
      U = "https://u.example",
      TEST = "https://testnut.cashu.space";
    const plan = (
      b: Record<string, number>,
      o: Partial<PlanPaymentRequestMintArgs> = {},
    ) =>
      planPaymentRequestMint({
        amount: 100,
        acceptedMints: [],
        allowTestMints: false,
        balances: walletBalancesOf(b),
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
    eq(plan({ [D]: 500, [O]: 150 }), dir(O));
    eq(plan({ [D]: 500, [O]: 50 }), dir(D));
    eq(
      plan(
        { [D]: 500, "https://O.example": 150 },
        { acceptedMints: [D, `${O}/`] },
      ),
      dir("https://O.example"),
    );
    eq(plan({ [D]: 500, [O]: 150 }, { acceptedMints: [D] }), dir(D));
    mo(
      plan(
        { [O]: 100, [D]: 10_000 },
        { acceptedMints: [O], sendFee: (m) => (m === O ? 1 : 0) },
      ),
      { _tag: "Lightning", targetMint: O },
    );
    eq(
      plan(
        { [O]: 104 },
        { acceptedMints: [U], mintsAdvisory: true, outsideMintFee: 4 },
      ),
      dir(O, 4),
    );
    mo(
      plan(
        { [O]: 103 },
        { acceptedMints: [U], mintsAdvisory: true, outsideMintFee: 4 },
      ),
      { _tag: "Lightning", targetMint: U },
    );
    eq(plan({ [D]: 60, [O]: 80 }, { acceptedMints: [D] }), mv(O, D));
    eq(plan({ [D]: 60, [O]: 80 }), mv(O, D));
    eq(plan({ [D]: 60, [O]: 80 }, { acceptedMints: [U] }), ins);
    eq(plan({ [D]: 500, [O]: 300, [T]: 20 }, { acceptedMints: [U, T] }), {
      _tag: "Lightning",
      targetMint: T,
      addsMint: false,
      sources: [
        { mint: O, amount: 300 },
        { mint: D, amount: 500 },
      ],
    });
    eq(plan({ [TEST]: 500 }), ins);
    eq(plan({ [D]: 500 }, { acceptedMints: [TEST] }), ins);
    eq(
      plan({ [TEST]: 500 }, { acceptedMints: [TEST], allowTestMints: true }),
      dir(TEST),
    );
    eq(
      [null, 0, 100, 1000].map((p) => sendFeeAllowance(p, 100)),
      [0, 0, 2, 16],
    );
    const gate = <A>(v: A) => {
      let open = () => {};
      const p = new Promise<A>((r) => (open = () => r(v)));
      return { open, task: () => p };
    };
    const tick = () => new Promise((r) => setTimeout(r));
    const held: Promise<void>[] = [];
    const ops = makeWalletOps(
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
    const gOps = makeWalletOps(
      (r) => changes.push(r),
      () => {},
      () =>
        new Promise<() => void>((res) => {
          grant = () => res(() => (rel += 1));
        }),
    );
    const gq = gOps.runQueuedTask(async () => (started.push("q"), "ok"));
    await tick();
    eq(started, []);
    grant();
    eq(await gq, "ok");
    eq(rel, 1);
    const rej = makeWalletOps(
      (r) => changes.push(r),
      () => {},
      () => Promise.reject(new Error("wipe")),
    );
    await expect(
      rej.runExclusiveTask(async () => (started.push("x"), "no")),
    ).rejects.toThrow("wipe");
    eq(started, ["q"]);
    expect(changes.at(-1)).toBe(false);
    const dead = mUrl("https://dead.example"),
      live = mUrl("https://live.example");
    const ans = (bad: L.MintUrl[]) => async (m: L.MintUrl) =>
      bad.includes(m) ? "unreachable" : "answered";
    const isBad = (o: string) => o === "unreachable";
    const r1 = makeMintReachability();
    const fn1 = vi.fn(ans([dead]));
    eq(await attemptAtMints([dead, live], r1, () => true, fn1, isBad), {
      mint: live,
      outcome: "answered",
    });
    eq(
      fn1.mock.calls.map(([m]) => m),
      [dead, live],
    );
    fn1.mockClear();
    await attemptAtMints([dead, live], r1, () => true, fn1, isBad);
    eq(
      fn1.mock.calls.map(([m]) => m),
      [live],
    );
    const r2 = makeMintReachability();
    const fn2 = vi.fn(ans([dead, live]));
    eq(await attemptAtMints([dead, live], r2, () => false, fn2, isBad), {
      mint: dead,
      outcome: "unreachable",
    });
    expect(fn2).toHaveBeenCalledOnce();
    eq(r2.rank([dead, live]), [dead, live]);
  });
});
