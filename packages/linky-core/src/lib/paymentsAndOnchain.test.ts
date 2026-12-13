// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- ambient declaration for ESM subpath import
/// <reference path="./bcUr.d.ts" />
import {
  deriveLnurlAuthPublicKeyHex,
  signLnurlAuthChallenge,
} from "@linky-fit/identity";
import * as LSH from "@linky-fit/linkshu";
import * as PR from "@linky-fit/linkshu/payment-request";
import * as L from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import * as LS from "@linky-fit/linksync";
import * as OT from "@linky-fit/onchain-transfer";
import { hexToBytes } from "@noble/hashes/utils.js";
import { encode } from "cbor-x";
import { Effect, Exit, Schema } from "effect";
import { getPublicKey, nip19 } from "nostr-tools";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Tst from "../testing/index";
import {
  encodeBase64Url,
  FALLBACK_PRODUCTION_MINT_URL as MAIN,
} from "../utils";
import { TransactionId } from "./migrations";
import * as MS from "./misc";
import * as W from "./wallet";
const {
  buildCashuToken,
  createSecretKey,
  createStoredProofFixture: mkPr,
  createTransferFixture: mkTr,
  makeTestLinkyStore,
  memoryKv,
  nulls,
  reencodeCashuToken,
} = Tst;
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const is = (a: unknown, b: unknown) => expect(a).toBe(b);
const mo = (a: unknown, b: Record<string, unknown>) =>
  expect(a).toMatchObject(b);
const runS = Effect.runSync;
const TX_N = nulls("contactId error fee hiddenReason mint note pendingLabel");
const ROW_N = nulls(
  "amount fee method note detailsJson iconKind contactId mint unit error pendingLabel",
);
const OP_N = nulls(
  "keysetId feeReserve inputsTotal invoice sourceMint counter locked expiresAt tokenText error",
);
const M1 = "https://cashu.cz";
const M2 = "https://kashu.me";
const EX = "https://mint.example.com";
const EX_C = "https://Mint.Example.com";
const ME = "https://mint.example";
const PK = "1b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f";
const CREQB =
  "CREQB1QYQQSDNXV4JK2CMPVCPQQZQQQQQQQQQQQQ2SXQQPQQZQQQGQQUQGSQGQQYQQYQPQRUS58MCHZDDXUJUK58520V7JSJENVW3GNJD6N3TXASWG9GGLFJMSXQQMQ9EPSAMNWVAZ7TMJV4KXZ7FWWDHX7UN59EEK7CMFV9KQXQQNQ9EPQAMNWVAZ7TMWDAEHGU3WWA5KUEGRQQGQZUSDWAEHXW309AHX7UEWD3HKCQCQZUQHY9RHWDEN5TE0WFJKCCTE9EJXZMT4WVHXJMCDM3ZKJ";
const NOW = 1_700_000_000;
const dec = Schema.decodeUnknownSync;
const mUrl = LSH.MintUrl.make;
const nneg = LSH.NonNegativeAmount.make;
const nprof = (r = "wss://relay.example") =>
  nip19.nprofileEncode({ pubkey: PK, relays: r ? [r] : [] });
const jRes = (o: unknown) =>
  new Response(JSON.stringify(o), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
afterEach(() => vi.restoreAllMocks());
describe("payments, mints, NUT-18, history, LNURL & onchain", () => {
  it("repairs mint info, maps holdings/spellings, gates test mints, and tracks cashu transfers", () => {
    const u = "https://cashu.example";
    const r0 = {
      feesJson: '{"ppk":100,"raw":null}',
      id: "r1",
      infoJson: `{"name":"M","desc":"${"x".repeat(1200)}"}`.slice(0, 1000),
      lastCheckedAtSec: 1_757_900_000,
      url: u,
    };
    eq(W.repairStoredMintInfoRow(r0), {
      ...r0,
      infoJson: null,
      lastCheckedAtSec: null,
    });
    const info = (ov: Partial<LSH.MintInfo> = {}) =>
      new LSH.MintInfo({
        url: mUrl(u),
        name: "Cashu",
        inputFeePpk: 100,
        supportsMpp: true,
        supportsP2pk: false,
        isFakeLightning: false,
        iconUrl: `${u}/icon.png`,
        ...ov,
      });
    const f = W.mintInfoRowFields(info());
    is(W.getMintFeePpk(f.feesJson), 100);
    is(f.supportsMpp, "1");
    is(W.resolveMintIcon(u, f.infoJson, new Set()).url, `${u}/icon.png`);
    is(
      W.getMintFeePpk(W.mintInfoRowFields(info({ inputFeePpk: 0 })).feesJson),
      0,
    );
    const f0 = W.mintInfoRowFields(
      info({ inputFeePpk: null, supportsMpp: false }),
    );
    mo(f0, { feesJson: null, supportsMpp: null });
    const ps: [string, number, LSH.StoredProof["state"]][] = [
      [M1, 8, "available"],
      [M1, 4, "available"],
      [M1, 2, "held"],
      [M1, 1, "handedOut"],
      [M1, 1, "externalized"],
      [M1, 16, "spent"],
      [M2, 32, "available"],
    ];
    const dDef = (mint: string, amount: number) =>
      mkTr({ kind: "deferredReceive", status: "pending", mint, amount });
    const h = W.mintHoldings(
      ps.map(([mint, amount, state]) => mkPr({ mint, amount, state })),
      [dDef(M1, 21), dDef("https://off.ex", 5)],
    );
    eq(W.holdingOf(h, `${M1}/`), { balance: 12, pending: 21 });
    eq(W.holdingOf(h, "https://off.ex"), { balance: 0, pending: 5 });
    is(W.holdingOf(h, M2).balance, 32);
    is(W.holdingOf(h, "https://u.ex").balance, 0);
    for (const [st, nm] of [
      [EX_C, EX],
      [`${EX}/?ref=x#y`, EX],
      ["https://mint.minibits.cash", "https://mint.minibits.cash/Bitcoin"],
    ]) {
      const bs = [
        { amount: 70, mint: "https://o.ex" },
        { amount: 30, mint: st },
      ];
      is(W.storedMintSpelling(bs, nm), st);
    }
    const sp = [
      { amount: 20, mint: EX },
      { amount: 0, mint: "https://MINT.example.com" },
      { amount: 50, mint: EX_C },
    ];
    is(W.storedMintSpelling(sp, EX), EX_C);
    const balList = [
      [EX_C, 100],
      [EX, 80],
      ["https://mint.minibits.cash", 60],
      ["https://foreign.example", 50],
    ].map(([m, a]) => ({ amount: Number(a), mint: mUrl(String(m)) }));
    const send = (d: string, amount: number) =>
      LSH.planSendMint({
        balances: balList,
        isPreferredMint: W.isSpellingOf(d),
        amount,
      });
    is(send(EX, 40), "https://mint.minibits.cash");
    is(send("https://mint.minibits.cash/Bitcoin", 40), EX_C);
    is(send(EX, 70), EX_C);
    const mb = (m: string, a: number) =>
      new LSH.MintBalance({ mint: mUrl(m), amount: nneg(a) });
    const wb = new LSH.WalletBalances({
      total: nneg(700),
      spendable: nneg(500),
      perMint: [mb("http://localhost:3338", 500), mb(M1, 150), mb(M2, 50)],
    });
    const vis = W.visibleWalletBalances(wb, false);
    eq(
      vis.perMint.map((e) => e.mint),
      [M1, M2],
    );
    is(vis.total, 200);
    is(vis.spendable, 150);
    const rmu = (def: string | null, mintUrls: string[]) =>
      W.requestMintUrls({
        allowTestMints: false,
        defaultMintUrl: def,
        mainMintUrl: MAIN,
        mintUrls,
      });
    eq(
      rmu("https://def.ex/", [
        "https://o.ex",
        "https://def.ex",
        "https://o.ex/",
      ]),
      ["https://def.ex", "https://o.ex"],
    );
    eq(rmu(null, ["https://testnut.cashu.space"]), [MAIN]);
    const tok = (n: string) => buildCashuToken({ secretPrefix: n });
    const key = (n: string) => W.tokenProofsKey(tok(n));
    const mkT = (
      id: string,
      kind: "send" | "receive",
      status: LSH.TokenTransfer["status"],
      ex: Record<string, unknown> = {},
    ) =>
      dec(LSH.TokenTransfer)(
        mkTr({ id, kind, status, tokenText: tok(id), ...ex }),
      );
    const [I1, I2, I3, I4, I5] = [
      "AQEBAQEBAQEBAQEBAQEBAQ",
      "AgICAgICAgICAgICAgICAg",
      "AwMDAwMDAwMDAwMDAwMDAw",
      "BAQEBAQEBAQEBAQEBAQEBA",
      "BQUFBQUFBQUFBQUFBQUFBQ",
    ];
    const dTr = (
      id: string,
      status: "pending" | "done",
      t: string,
      unit = "sat",
    ) => mkTr({ id, kind: "deferredReceive", status, tokenText: t, unit });
    const taken = W.takenTokenProofs(
      [
        mkT(I1, "send", "issued"),
        mkT(I2, "receive", "done"),
        mkT(I3, "receive", "pending"),
      ],
      [dTr(I4, "pending", tok("def")), dTr(I5, "done", tok("dis"))],
    );
    eq([...taken].sort(), [key(I1), key(I2), key("def"), key("dis")].sort());
    const hTok = tok("handed");
    const hand = dTr(I4, "done", hTok);
    const failRx = (error: string) =>
      mkT(I5, "receive", "failed", { tokenText: hTok, error });
    is(
      W.takenTokenProofs(
        [failRx('{"_tag":"MintUnreachable","detail":"net"}')],
        [hand],
      ).has(key("handed")!),
      false,
    );
    is(
      W.takenTokenProofs([failRx('{"_tag":"TokenAlreadySpent"}')], [hand]).has(
        key("handed")!,
      ),
      true,
    );
    is(W.isShownDeferredReceive(dTr(I4, "pending", tok("d"), "sat")), true);
    is(W.isShownDeferredReceive(dTr(I4, "pending", tok("d"), "usd")), false);
    is(W.isShownDeferredReceive(dTr(I4, "done", tok("d"), "sat")), false);
    const [cl, fg, op, rt, rx] = [
      mkT(I1, "send", "done"),
      mkT(I2, "send", "done"),
      mkT(I5, "send", "issued"),
      mkT(I3, "send", "returned"),
      mkT(I4, "receive", "done"),
    ];
    const outPr = mkPr({
      id: "CAgICAgICAgICAgICAgICA",
      operationId: fg.id,
      state: "handedOut",
    });
    eq(
      [...W.sentTokenClaims([cl, fg, op, rt, rx], [outPr])],
      [
        [W.tokenProofsKey(cl.tokenText), true],
        [W.tokenProofsKey(fg.tokenText), false],
        [W.tokenProofsKey(op.tokenText), false],
        [W.tokenProofsKey(rt.tokenText), false],
      ],
    );
    const { payload, v4 } = reencodeCashuToken(tok("paid"));
    const sd = mkT(I1, "send", "done", { tokenText: v4 });
    const claims = W.sentTokenClaims([sd], []);
    is(
      W.getCashuTokenMessageInfo(payload, new Set(), true, claims)?.sent,
      "claimed",
    );
    is(
      W.getCashuTokenMessageInfo(payload, W.takenTokenProofs([sd], []))
        ?.isValid,
      false,
    );
  });
  it("parses NUT-18 requests, matches status strictly by id, settles history, and publishes tokens", async () => {
    const parse = (fields: Record<string, unknown>) =>
      W.parseCashuPaymentRequestMessage(
        `creqA${encodeBase64Url(encode({ a: 21, u: "sat", ...fields }))}`,
      );
    const np = nprof("wss://relay.damus.io");
    const R1 = PR.PaymentRequestId.make("req-1");
    const R2 = PR.PaymentRequestId.make("other");
    const reqMsg = W.buildCashuPaymentRequestMessage({
      amount: 21000,
      description: "Pay",
      mintUrls: [ME],
      recipientNprofile: np,
      requestId: R1,
    });
    mo(W.parseCashuPaymentRequestMessage(reqMsg), {
      amount: 21000,
      description: "Pay",
      mintUrls: [ME],
      requestId: "req-1",
      transportNprofile: np,
      transportPubkeyHex: PK,
      unit: "sat",
    });
    const ex = nprof();
    const post = { t: "post", a: "https://pay.example/1" };
    const parseCases: [Record<string, unknown>, Record<string, unknown>][] = [
      [
        {
          t: [post, { t: "nostr", a: ex }],
          m: [ME],
          mp: true,
          sm: [
            { mn: "bolt12", mf: 1 },
            { mn: "bolt11", mf: 3 },
          ],
        },
        {
          preferredTransport: "post",
          transportRelays: ["wss://relay.example"],
          mintsAdvisory: true,
          outsideMintFee: 3,
        },
      ],
      [
        {
          t: [
            { t: "nostr", a: "bad" },
            { t: "nostr", a: ex },
          ],
          sm: [{ mn: "onchain", mf: 5 }, { mn: "bolt12" }],
        },
        {
          preferredTransport: "nostr",
          transportNprofile: ex,
          outsideMintFee: 5,
        },
      ],
      [
        { t: [{ t: "nostr", a: ex, g: [["n", "04"]] }, post] },
        {
          preferredTransport: "post",
          transportNprofile: null,
          transportPostUrl: post.a,
        },
      ],
      [
        { t: [{ t: "nostr", a: ex, g: [["n", "04"]] }] },
        { preferredTransport: null, transportNprofile: null },
      ],
    ];
    for (const [f, want] of parseCases) mo(parse(f), want);
    for (const g of [
      [
        ["n", "04"],
        ["n", "17"],
      ],
      undefined,
      [["x", "o"]],
    ])
      mo(parse({ t: [{ t: "nostr", a: ex, ...(g ? { g } : {}) }, post] }), {
        preferredTransport: "nostr",
        transportNprofile: ex,
      });
    mo(W.parseCashuPaymentRequestMessage(CREQB), {
      amount: 21,
      encodedRequest: CREQB,
      mintUrls: [],
      preferredTransport: "nostr",
      requestId: "6feeecaf",
      transportPubkeyHex:
        "1f2143ef17135a6e4b96a1e8a7b3d284b3363a289c9ba9c566ec1c82a11f4cb7",
    });
    is(parse({ nutroot: { k: `02${"cd".repeat(32)}` } }), null);
    const NP0 = nprof("");
    const req = (id: PR.PaymentRequestId | null, amt: number | null = 21) =>
      id === null || amt === null
        ? `creqA${encodeBase64Url(encode({ ...(amt === null ? {} : { a: amt }), ...(id === null ? {} : { i: id }), u: "sat", m: [] }))}`
        : W.buildCashuPaymentRequestMessage({
            amount: amt,
            mintUrls: [],
            recipientNprofile: NP0,
            requestId: id,
          });
    const pf = [{ id: "009a1f293253e41e", amount: 21, secret: "s", C: "02ab" }];
    const pay = (id: PR.PaymentRequestId | null) =>
      PR.encodePaymentRequestPayload({ id, mint: ME, unit: "sat", proofs: pf });
    const bare = `cashuA${encodeBase64Url(new TextEncoder().encode(JSON.stringify({ token: [{ mint: ME, proofs: pf }], unit: "sat" })))}`;
    const rw = (
      rumorId: string,
      direction: "in" | "out",
      content: string,
      createdAtSec: number,
      replyToId: string | null = null,
    ) => ({ content, createdAtSec, direction, replyToId, rumorId });
    const full: W.ReceivedSatByRequestId = new Map([[R1, 21]]);
    const stOf = (rows: ReturnType<typeof rw>[], rec = full) =>
      W.paymentRequestAnswersByRumorId(rows, rec).get("req") ?? "requested";
    const cases: readonly [
      "in" | "out",
      "in" | "out",
      string,
      W.ReceivedSatByRequestId,
      string | null,
      string,
    ][] = [
      ["in", "out", pay(R1), full, null, "paid"],
      ["in", "in", pay(R1), full, null, "requested"],
      ["out", "in", pay(R1), new Map([[R1, 20]]), null, "requested"],
      ["out", "in", pay(R1), full, null, "paid"],
      ["out", "in", pay(R1), new Map([[R2, 21]]), null, "requested"],
      ["out", "in", pay(R2), new Map(), "req", "requested"],
      ["out", "in", bare, new Map(), "req", "requested"],
      ["in", "out", bare, full, "req", "paid"],
    ];
    for (const [rd, pd, c, rec, rep, want] of cases)
      is(
        stOf([rw("req", rd, req(R1), 1), rw("pay", pd, c, 2, rep)], rec),
        want,
      );
    const any = [
      rw("req", "out", req(R1, null), 1),
      rw("pay", "in", pay(R1), 2),
    ];
    is(stOf(any, new Map()), "requested");
    is(stOf(any, new Map([[R1, 1]])), "paid");
    const inc = { content: pay(R1), direction: "in" as const };
    is(
      W.requestIdFulfilledBy(inc, [{ content: req(R1), direction: "out" }]),
      R1,
    );
    for (const [p, d] of [
      [inc, "in"],
      [{ ...inc, direction: "out" }, "out"],
      [{ ...inc, content: "cashuBfake" }, "out"],
    ] as const)
      is(W.requestIdFulfilledBy(p, [{ content: req(R1), direction: d }]), null);
    type RecR = Parameters<typeof W.receivedSatByRequestId>[0][number];
    const rr = (
      id: string | null,
      amount: number | null,
      ov: Partial<RecR> = {},
    ): RecR => ({
      amount,
      detailsJson: id ? JSON.stringify({ requestId: id }) : null,
      direction: "in",
      method: "cashu_receive",
      status: "ok",
      unit: "sat",
      ...ov,
    });
    eq(
      W.receivedSatByRequestId([
        rr("req-1", 10),
        rr("req-1", 11),
        rr("other", 5),
        rr(null, 50),
      ]),
      new Map([
        [R1, 21],
        [R2, 5],
      ]),
    );
    for (const ov of [
      { status: "error" },
      { direction: "out" },
      { method: "cashu_chat" },
      { unit: "usd" },
    ])
      eq(W.receivedSatByRequestId([rr("req-1", 21, ov)]), new Map());
    const txItem: W.TransactionItem = {
      ...TX_N,
      amount: 70,
      category: "cashu",
      createdAtSec: 1,
      details: { requestId: R1 },
      direction: "in",
      id: "r",
      isReturned: false,
      method: "cashu_chat",
      status: "ok",
      unit: "sat",
    };
    is(
      W.transactionRequestStatus(txItem, new Map([[R1, 19]]), new Set()),
      "pending",
    );
    is(
      W.transactionRequestStatus(txItem, new Map([[R1, 70]]), new Set()),
      "paid",
    );
    const txR = (
      ov: Partial<LS.TransactionRecord> = {},
    ): LS.TransactionRecord => ({
      ...ROW_N,
      id: TransactionId.orThrow("AAAAAAAAAAAAAAAAAAAAAA"),
      ownerId: LS.OwnerId.orThrow("AAAAAAAAAAAAAAAAAAAAAA"),
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      createdAtSec: NOW,
      direction: "out",
      status: "ok",
      category: "cashu",
      ...ov,
    });
    const opR = (ov: Partial<typeof LSH.StoredOperation.Encoded> = {}) =>
      dec(LSH.StoredOperation)({
        ...OP_N,
        id: "op-1",
        kind: "melt",
        status: "pending",
        mint: ME,
        unit: "sat",
        amount: 42,
        quoteId: "quote-1",
        createdAt: NOW,
        ...ov,
      });
    const hist0 = (t: LS.TransactionRecord, o: LSH.StoredOperation) =>
      W.buildTransactionHistory([t], [o]).transactions[0];
    const mRow = txR({
      status: "pending",
      mint: ME,
      detailsJson: '{"meltQuoteId":"quote-1"}',
    });
    mo(hist0(mRow, opR({ status: "unpaid" })), {
      status: "error",
      hiddenReason: null,
    });
    const rxOp = opR({
      kind: "receive",
      status: "failed",
      quoteId: null,
      tokenText: "cashuBtok",
    });
    mo(
      hist0(
        txR({ id: LS.transactionIdForOperation(rxOp.id), direction: "in" }),
        rxOp,
      ),
      { status: "ok", hiddenReason: null },
    );
    const sdOp = opR({
      kind: "send",
      status: "done",
      quoteId: null,
      tokenText: "cashuBsent",
    });
    mo(
      hist0(
        txR({ id: LS.transactionIdForOperation(sdOp.id), status: "pending" }),
        sdOp,
      ),
      { status: "pending" },
    );
    const declined = W.deriveDeclinedRequestIds([
      { content: CREQB, rumorId: "r1", createdAtSec: 1 },
      {
        content: W.buildLinkyPaymentRequestDeclineMessage("r1"),
        rumorId: "r2",
        createdAtSec: 2,
      },
    ]);
    eq(declined, new Set(["6feeecaf"]));
    const myNp = nip19.npubEncode(getPublicKey(createSecretKey(1)));
    const ctNp = nip19.npubEncode(getPublicKey(createSecretKey(2)));
    const ctId = LS.createIdFromString<"Contact">("contact");
    const pTok = buildCashuToken({ amounts: [100], unit: "sat" });
    const sAt = L.UnixSeconds.make(1_730_000_000);
    const mkArgs = () => {
      const ids = ["token-client", "notice-client"];
      return {
        appendLocalNostrMessage: vi.fn(() => ({
          id: "new-msg",
          written: MS.NO_WRITE,
        })),
        batches: [{ amount: 100, mint: ME, token: pTok, unit: "sat" }],
        contactId: ctId,
        contactNpub: ctNp,
        currentNpub: myNp,
        dependencies: {
          makeId: () => ids.shift() ?? "x",
          nowSec: () => 1_730_000_000,
        },
        enqueueOutbox: vi
          .fn<W.EnqueueOutbox>()
          .mockImplementation((i) =>
            Promise.resolve(
              Exit.succeed(
                Tst.enqueueReceiptOf(
                  i.ref,
                  i.op.draft.clientId ?? L.ClientId.make("token-client"),
                  sAt,
                ),
              ),
            ),
          ),
        logPayStep: vi.fn(),
        nostrMessagesLocal: [],
        pendingMessageId: null,
        sendPaymentNotice: vi
          .fn<W.SendPaymentNotice>()
          .mockImplementation((d) =>
            Promise.resolve(
              Exit.succeed(
                Tst.paymentNoticeReceiptOf(
                  d.clientId ?? L.ClientId.make("notice-client"),
                  sAt,
                ),
              ),
            ),
          ),
        updateLocalNostrMessage: vi.fn(() => MS.NO_WRITE),
      };
    };
    const a1 = mkArgs();
    let resW!: (o: MS.WriteOutcome) => void;
    a1.appendLocalNostrMessage.mockReturnValue({
      id: "p1",
      written: new Promise<MS.WriteOutcome>((r) => {
        resW = r;
      }),
    });
    const pub = W.publishCashuMessagePayment(a1);
    await Promise.resolve();
    expect(a1.enqueueOutbox).not.toHaveBeenCalled();
    expect(a1.sendPaymentNotice).not.toHaveBeenCalled();
    resW({ ok: true });
    mo(await pub, { publishedTokenTexts: [pTok] });
    expect(a1.enqueueOutbox).toHaveBeenCalledOnce();
    const a2 = mkArgs();
    a2.appendLocalNostrMessage.mockReturnValue({
      id: "p2",
      written: Promise.resolve({ ok: false, error: "storage unavailable" }),
    });
    await expect(W.publishCashuMessagePayment(a2)).rejects.toThrow(
      "storage unavailable",
    );
    expect(a2.enqueueOutbox).not.toHaveBeenCalled();
    const a3 = mkArgs();
    a3.enqueueOutbox.mockResolvedValue(
      Exit.fail({ _tag: "LinkstrNotConfigured" }),
    );
    mo(await W.publishCashuMessagePayment(a3), {
      hasPendingMessages: true,
      publishedTokenTexts: [],
      unpublishedTokenTexts: [pTok],
      publishErrors: [
        {
          clientId: "token-client",
          error: "LinkstrNotConfigured",
          token: pTok,
        },
      ],
    });
    expect(a3.updateLocalNostrMessage).not.toHaveBeenCalled();
    expect(a3.sendPaymentNotice).not.toHaveBeenCalled();
  });
  it("extracts tokens, tracks auto-accept, melts, handles LNURL/QR, and runs onchain transfers", async () => {
    const p1 = {
      amount: 2,
      C: `02${"dd".repeat(32)}`,
      id: "01ba87f253ad005f869fbd4828d14bb912c907c266202d34ff4cab9e761ce39104",
      secret: "fa".repeat(32),
    };
    const p2 = {
      ...p1,
      amount: 3,
      C: `03${"a7".repeat(32)}`,
      secret: "5b".repeat(32),
    };
    const bdl = JSON.stringify({
      id: "e",
      mint: M1,
      unit: "sat",
      proofs: [[p1, p2]],
    });
    expect(W.extractCashuTokenFromText(bdl)).toMatch(/^cashuA/);
    is(W.isStandaloneCashuTokenMessage(bdl), true);
    const ofr = JSON.stringify({
      amountSat: 76,
      amountText: "76 sat",
      offerId: "o1",
      offererPublicKey: "pk",
      status: "offered",
      statusUpdatedAtSec: 1,
      text: "x",
      type: "linky.bank_payment_offer",
      version: 1,
    });
    is(W.extractCashuTokenFromText(ofr), null);
    const raw = buildCashuToken();
    is(W.extractCashuTokenFromText(`cashu://${raw}`), raw);
    is(W.extractCashuTokenFromText(`web+cashu://${raw}`), raw);
    const { kv } = memoryKv();
    W.markCashuAutoAcceptResolved(kv, { id: "row-1", rumorId: "rumor-1" });
    is(W.readResolvedCashuAutoAcceptKeys(kv).has("rumor-1"), true);
    const qId = LSH.QuoteId.make("q1");
    const mRes = (status: LSH.MeltResumeResult["status"]) =>
      new LSH.MeltResumeResult({
        quoteId: qId,
        mint: mUrl(ME),
        operationId: LSH.OperationId.make("op1"),
        amount: LSH.Amount.make(40),
        status,
        receipt:
          status === "paid"
            ? new LSH.MeltReceipt({
                mint: mUrl(ME),
                quoteId: qId,
                paidAmount: LSH.Amount.make(40),
                feeReserve: nneg(2),
                feePaid: nneg(0),
                changeAmount: nneg(2),
              })
            : null,
      });
    eq(W.meltTransactionPatch(mRes("paid")), { status: "ok", amount: 40 });
    is(W.meltTransactionPatch(mRes("pending")), null);
    is(W.meltTransactionPatch(mRes("unresolved")), null);
    const mockFix = (msat: number) =>
      vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          jRes({
            callback: "https://lnbits.cz/cb",
            maxSendable: msat,
            minSendable: msat,
            metadata: '[["text/plain","p"]]',
            tag: "payRequest",
          }),
        )
        .mockResolvedValueOnce(jRes({ pr: `lnbc${msat * 10}p1inv` }));
    const fetchInv = () =>
      LSH.fetchLnurlInvoiceForTarget(
        "fixed@lnbits.cz",
        4352,
        undefined,
        W.lnurlProxyFallback(null),
      );
    const spy = mockFix(4360500);
    await expect(fetchInv()).resolves.toMatchObject({
      pr: "lnbc43605000p1inv",
    });
    is(
      new URL(String(spy.mock.calls[1]?.[0])).searchParams.get("amount"),
      "4360500",
    );
    vi.restoreAllMocks();
    mockFix(5000000);
    await expect(fetchInv()).rejects.toThrow("Amount out of LNURL range");
    vi.restoreAllMocks();
    const k1 = "a".repeat(64);
    const nsec = nip19.nsecEncode(new Uint8Array(32).fill(3));
    const aSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jRes({ status: "OK" }));
    const prev = MS.parseLnurlAuthTarget(
      `https://example.com/lnurl-auth?tag=login&k1=${k1}&action=login`,
    )!;
    await MS.submitLnurlAuth({ nsec, preview: prev, proxyOrigin: () => "" });
    const id = L.identityFromNsec(nsec)!;
    const px = new URL(String(aSpy.mock.calls[0]?.[0]), "http://localhost");
    const call = new URL(px.searchParams.get("url") ?? "");
    const sig = signLnurlAuthChallenge({
      challenge: hexToBytes(k1),
      domain: "example.com",
      nostrSecretKey: id.secretKey,
    }).signatureHex;
    is(px.pathname, "/api/lnurlp");
    is(call.origin + call.pathname, "https://example.com/lnurl-auth");
    is(
      call.searchParams.get("key"),
      deriveLnurlAuthPublicKeyHex(id.secretKey, "example.com"),
    );
    is(call.searchParams.get("sig"), sig);
    const { UR, UREncoder } =
      await import("@gandlaf21/bc-ur/dist/lib/es6/index.js");
    const big = `cashuB${"o2FtcGh0dHBzOi8vY2FzaHUuY3phdWNzYXRhdIGiYWlIAbqH8lOtAF9hcI".repeat(40)}`;
    const enc = new UREncoder(
      UR.fromBuffer(new Uint8Array(new TextEncoder().encode(big))),
      150,
      0,
    );
    const reader = await MS.createAnimatedQrReader();
    let doneQr: string | null = null;
    for (const p of Array.from({ length: enc.fragmentsLength }, () =>
      enc.nextPart(),
    ).reverse()) {
      const r = reader.receive(p);
      if (r.status === "done") doneQr = r.payload;
    }
    is(doneQr, big);
    const op = L.Pubkey.make(makeIdentity().pubkey);
    const me = makeIdentity().pubkey;
    const cfg = Tst.onchainConfigFixture();
    const ADDR = Tst.REGTEST_ADDRESS;
    const U = Tst.onchainTransferUpdateFixture;
    const V = Tst.onchainTransferViewFixture;
    const sendD: W.NewOnchainTransferDraft = {
      direction: "send",
      amount: 100_000,
      payoutAddress: ADDR,
    };
    const recvD: W.NewOnchainTransferDraft = {
      direction: "receive",
      amount: null,
      payoutAddress: "",
    };
    const myProf = nip19.nprofileEncode({ pubkey: me, relays: [] });
    const stored = (
      draft: W.NewOnchainTransferDraft,
      o: {
        up?: (id: LS.OnchainTransferId) => OT.OnchainTransferUpdate;
        reqAmt?: number;
        rec?: number;
        paid?: number;
      } = {},
    ) => {
      const repo = LS.makeOnchainTransfersRepository(
        makeTestLinkyStore().store,
      );
      const tid = LS.createId<"OnchainTransfer">();
      const ur =
        draft.direction === "receive"
          ? W.buildCashuPaymentRequestMessage({
              amount: o.reqAmt ?? null,
              mintUrls: [cfg.mintUrl],
              recipientNprofile: myProf,
              requestId: PR.PaymentRequestId.make(tid),
            })
          : null;
      const plan = W.planOnchainTransfer({
        draft,
        config: cfg,
        id: tid,
        nowSec: NOW,
        operator: op,
        userPaymentRequest: ur,
      })!;
      runS(repo.insert(plan.row));
      if (o.up)
        runS(
          repo.update(tid, {
            updateJson: OT.encodeTransferUpdateColumn(o.up(tid)),
          }),
        );
      const mp = (v?: number) =>
        new Map(v === undefined ? [] : [[PR.PaymentRequestId.make(tid), v]]);
      return W.onchainTransferView(runS(repo.all)[0], op, {
        paidAtSec: mp(o.paid),
        received: mp(o.rec),
      });
    };
    mo(stored(sendD), {
      phase: "waitingForDetails",
      amount: 100_000,
      fee: 1_000,
      sendAmount: 101_000,
      payoutAddress: ADDR,
    });
    is(stored(sendD, { up: U, paid: NOW })?.phase, "sent");
    mo(stored(recvD), {
      phase: "waitingForDetails",
      anyAmount: true,
      amount: 100_000,
    });
    const terms =
      (status: "fundsSeen" | "fundsReceived") => (tid: LS.OnchainTransferId) =>
        U(tid, {
          status,
          fee: 1_486,
          sendAmount: 150_000,
          receivedAmount: 150_000,
        });
    mo(stored(recvD, { up: terms("fundsSeen") }), {
      phase: "depositSeen",
      amount: 148_514,
      fee: 1_486,
      sendAmount: 150_000,
    });
    is(stored(recvD, { up: terms("fundsReceived") })?.phase, "waitingForEcash");
    is(
      stored(recvD, { up: terms("fundsReceived"), rec: 148_513 })?.phase,
      "waitingForEcash",
    );
    is(
      stored(recvD, { up: terms("fundsReceived"), rec: 148_514 })?.phase,
      "completed",
    );
    const fixed = stored(recvD, {
      up: (tid) => U(tid, { status: "fundsReceived", fee: 0, sendAmount: 1 }),
      reqAmt: 100_000,
      rec: 1,
    });
    mo(fixed, { phase: "waitingForEcash", anyAmount: false });
    is(W.newOnchainTransferProblem(sendD, cfg), null);
    is(
      W.newOnchainTransferProblem(
        { ...sendD, payoutAddress: Tst.MAINNET_ADDRESS },
        cfg,
      ),
      "payoutAddressInvalid",
    );
    is(
      W.newOnchainTransferProblem({ ...sendD, payoutAddress: " " }, cfg),
      "payoutAddressMissing",
    );
    const ev = (author: L.Pubkey, c: OT.OnchainConfig, sec: number) => {
      const id = L.EventId.make(sec.toString(16).padStart(64, "0"));
      const at = L.UnixSeconds.make(sec);
      const tags = [["d", OT.ONCHAIN_CONFIG_IDENTIFIER]];
      const { content } = OT.onchainConfigDraft(c);
      const event = new L.SignedPlainEvent({
        id,
        pubkey: author,
        created_at: at,
        kind: 30078,
        tags,
        content,
        sig: "cd".repeat(64),
      });
      return new L.AppDataEvent({
        eventId: id,
        author,
        identifier: OT.ONCHAIN_CONFIG_IDENTIFIER,
        tags,
        content,
        createdAt: at,
        event,
      });
    };
    const paused = Tst.onchainConfigFixture({ paused: true });
    const oth = makeIdentity().pubkey;
    eq(
      W.newestOnchainConfig(
        [
          ev(op, cfg, 1),
          ev(oth, Tst.onchainConfigFixture({ feeBasisPoints: 0 }), 3),
          ev(op, paused, 2),
        ],
        op,
      ),
      paused,
    );
    is(W.newestOnchainConfig([ev(oth, cfg, 1)], op), null);
    const tr = V();
    const decReq = PR.decodePaymentRequest(
      W.onchainSendPaymentRequest(tr, cfg.mintUrl, op),
    );
    mo(decReq, {
      amount: 101_000,
      unit: "sat",
      mints: [cfg.mintUrl],
      id: tr.id,
    });
    eq(decReq?.transports, [
      expect.objectContaining({
        type: "nostr",
        target: nip19.nprofileEncode({ pubkey: op, relays: [] }),
      }),
    ]);
    let n = 0;
    const msg = (m: OT.OnchainTransferMessage, from: L.Pubkey = op) =>
      new L.AppMessageReceived({
        messageId: L.RumorId.make((n += 1).toString(16).padStart(64, "0")),
        from,
        app: OT.onchainTransferChannel.app,
        content: OT.onchainTransferChannel.draft(me, m).content,
        clientId: null,
        sentAt: L.UnixSeconds.make(NOW),
      });
    const mkO = (peer: L.Pubkey = op) => {
      const transfers = LS.makeOnchainTransfersRepository(
        makeTestLinkyStore().store,
      );
      const tid = LS.createId<"OnchainTransfer">();
      const row = W.planOnchainTransfer({
        draft: recvD,
        config: cfg,
        id: tid,
        nowSec: NOW,
        operator: peer,
        userPaymentRequest: "creqAuser",
      })!.row;
      runS(transfers.insert(row));
      return {
        id: tid,
        transfers,
        row: () => runS(transfers.byId(tid)),
        apply: (e: L.AppMessageReceived) =>
          W.applyOnchainTransferAppMessage(e, {
            operator: op,
            transfers,
            onUpdated: vi.fn(),
          }),
      };
    };
    const rev = (r: { updateJson: string | null } | null) =>
      OT.decodeTransferUpdateColumn(r?.updateJson ?? null)?.revision ?? null;
    const a = mkO();
    const seen = U(a.id, {
      revision: 2,
      status: "fundsSeen",
      confirmations: 1,
    });
    await a.apply(msg(seen));
    const snap = a.row();
    await a.apply(msg(U(a.id, { revision: 1, depositAddress: ADDR })));
    await a.apply(msg(seen));
    eq(a.row(), snap);
    is(rev(a.row()), 2);
    await a.apply(msg(U(a.id, { revision: 3, status: "fundsReceived" })));
    is(rev(a.row()), 3);
    const str = L.Pubkey.make(makeIdentity().pubkey);
    const [b, c, d] = [mkO(), mkO(str), mkO()];
    await b.apply(msg(U(b.id), str));
    await c.apply(msg(U(c.id)));
    is(b.row()?.updateJson, null);
    is(c.row()?.updateJson, null);
    const upd = msg(U(d.id, { depositAddress: ADDR }));
    const noS = {
      ...d.transfers,
      byId: (tid: LS.OnchainTransferId) =>
        Effect.map(
          d.transfers.byId(tid),
          (x) => x && { ...x, role: null, peerPubkey: null },
        ),
    };
    eq(
      await W.applyOnchainTransferAppMessage(upd, {
        operator: op,
        transfers: noS,
      }),
      { ok: true, forNow: true },
    );
    is(d.row()?.depositAddress, null);
    eq(
      await W.applyOnchainTransferAppMessage(upd, {
        operator: op,
        transfers: d.transfers,
      }),
      { ok: true },
    );
    is(d.row()?.depositAddress, ADDR);
    const cid = LS.createId<"OnchainTransfer">();
    const done = V({
      id: cid,
      phase: "completed",
      payoutAddress: "bcrt1qshared",
      update: U(cid, { status: "completed", txid: "settled" }),
    });
    const newer = V({
      phase: "sent",
      payoutAddress: "bcrt1qshared",
      createdAtSec: NOW + 50,
    });
    const older = V({
      phase: "sent",
      payoutAddress: "bcrt1qshared",
      createdAtSec: NOW,
    });
    const other = V({
      phase: "sent",
      payoutAddress: "bcrt1qother",
      createdAtSec: NOW,
    });
    const etx = (txid: string): OT.EsploraTransaction => ({
      txid,
      vout: [{ scriptpubkey_address: "bcrt1qshared", value: 100_000 }],
      status: { confirmed: true, block_height: 10, block_time: NOW + 100 },
    });
    const esp: OT.EsploraClient = {
      addressTransactions: () => Effect.succeed([etx("settled"), etx("first")]),
      addressStats: () => Effect.die("u"),
      tipHeight: () => Effect.die("u"),
      transaction: () => Effect.die("u"),
    };
    const checked = await Effect.runPromise(
      W.checkOnchainPayouts([done, newer, older, other], "bcrt1qshared", esp),
    );
    eq(checked, [
      { id: older.id, check: { _tag: "found", txid: "first" } },
      { id: newer.id, check: { _tag: "notFound" } },
    ]);
    const item = (
      iid: string,
      sec: number,
      requestId: string,
      status: W.TransactionItem["status"] = "ok",
    ): W.TransactionItem => ({
      ...TX_N,
      amount: 101_000,
      category: "contacts",
      contactId: "op",
      createdAtSec: sec,
      details: { requestId },
      direction: "out",
      id: iid,
      isReturned: false,
      method: "cashu_chat",
      status,
      unit: "sat",
    });
    const tDone = V({ createdAtSec: 10, phase: "completed" });
    const same = item("same", 20, "other-req");
    eq(W.withOnchainTransfers([item("pay", 20, tDone.id), same], [tDone]), [
      { kind: "transaction", item: same },
      { kind: "onchainTransfer", transfer: tDone },
    ]);
    const tRdy = V({ createdAtSec: 10, phase: "readyToSend" });
    const [ip, ie] = [
      item("p", 20, tRdy.id, "pending"),
      item("f", 15, tRdy.id, "error"),
    ];
    eq(W.withOnchainTransfers([ip, ie], [tRdy]), [
      { kind: "transaction", item: ip },
      { kind: "transaction", item: ie },
    ]);
  });
});
