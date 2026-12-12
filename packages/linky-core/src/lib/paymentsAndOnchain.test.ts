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
import { memoryKv } from "../testing/appRegistry";
import {
  createStoredProofFixture as mkPr,
  createTransferFixture as mkTr,
} from "../testing/cashuInventory";
import { buildCashuToken, reencodeCashuToken } from "../testing/cashuToken";
import { makeTestLinkyStore } from "../testing/linkyStore";
import { createSecretKey } from "../testing/nostrKeys";
import * as OF from "../testing/onchainTransfers";
import { encodeBase64Url } from "../utils/base64";
import { FALLBACK_PRODUCTION_MINT_URL as MAIN } from "../utils/mint";
import { createAnimatedQrReader } from "./animatedQr";
import * as AA from "./autoAcceptedCashuMessages";
import * as CT from "./cashuTransfers";
import { TransactionId } from "./evoluIds";
import * as LA from "./lnurlAuth";
import { lnurlProxyFallback } from "./lnurlPay";
import { meltTransactionPatch } from "./meltRecovery";
import { holdingOf, mintHoldings } from "./mintHoldings";
import * as MI from "./mintInfoHelpers";
import { isSpellingOf, storedMintSpelling } from "./mintSpelling";
import { checkOnchainPayouts } from "./onchainPayouts";
import { withOnchainTransfers } from "./onchainTransferHistory";
import { applyOnchainTransferAppMessage as applyOT } from "./onchainTransferInbox";
import * as O from "./onchainTransfers";
import * as PRM from "./paymentRequestMessage";
import * as PRS from "./paymentRequestStatus";
import * as PUB from "./publishCashuMessagePayment";
import { requestMintUrls } from "./requestMintUrls";
import { NO_WRITE, type WriteOutcome } from "./storeWrite";
import { visibleWalletBalances } from "./testMintGate";
import { getCashuTokenMessageInfo } from "./tokenMessageInfo";
import * as TT from "./tokenText";
import * as TH from "./transactionHistory";
type Sp<S extends string> = S extends `${infer A} ${infer B}` ? A | Sp<B> : S;
function nulls<S extends string>(s: S): Record<Sp<S>, null>;
function nulls(s: string) {
  return Object.fromEntries(s.split(" ").map((k) => [k, null]));
}
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const is = (a: unknown, b: unknown) => expect(a).toBe(b);
const mo = (a: unknown, b: Record<string, unknown>) =>
  expect(a).toMatchObject(b);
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
    eq(MI.repairStoredMintInfoRow(r0), {
      ...r0,
      infoJson: null,
      lastCheckedAtSec: null,
    });
    const info = (ov: Partial<LSH.MintInfo> = {}) =>
      new LSH.MintInfo({
        url: LSH.MintUrl.make(u),
        name: "Cashu",
        inputFeePpk: 100,
        supportsMpp: true,
        supportsP2pk: false,
        isFakeLightning: false,
        iconUrl: `${u}/icon.png`,
        ...ov,
      });
    const f = MI.mintInfoRowFields(info());
    eq([MI.getMintFeePpk(f.feesJson), f.supportsMpp], [100, "1"]);
    is(MI.resolveMintIcon(u, f.infoJson, new Set()).url, `${u}/icon.png`);
    is(
      MI.getMintFeePpk(MI.mintInfoRowFields(info({ inputFeePpk: 0 })).feesJson),
      0,
    );
    mo(MI.mintInfoRowFields(info({ inputFeePpk: null, supportsMpp: false })), {
      feesJson: null,
      supportsMpp: null,
    });
    const pr = (
      mint: string,
      amount: number,
      state: LSH.StoredProof["state"],
    ) => mkPr({ mint, amount, state });
    const h = mintHoldings(
      [
        pr(M1, 8, "available"),
        pr(M1, 4, "available"),
        pr(M1, 2, "held"),
        pr(M1, 1, "handedOut"),
        pr(M1, 1, "externalized"),
        pr(M1, 16, "spent"),
        pr(M2, 32, "available"),
      ],
      [
        mkTr({
          kind: "deferredReceive",
          status: "pending",
          mint: M1,
          amount: 21,
        }),
        mkTr({
          kind: "deferredReceive",
          status: "pending",
          mint: "https://off.ex",
          amount: 5,
        }),
      ],
    );
    eq(holdingOf(h, `${M1}/`), { balance: 12, pending: 21 });
    eq(holdingOf(h, "https://off.ex"), { balance: 0, pending: 5 });
    eq(
      [holdingOf(h, M2).balance, holdingOf(h, "https://u.ex").balance],
      [32, 0],
    );
    for (const [st, nm] of [
      [EX_C, EX],
      [`${EX}/?ref=x#y`, EX],
      ["https://mint.minibits.cash", "https://mint.minibits.cash/Bitcoin"],
    ])
      is(
        storedMintSpelling(
          [
            { amount: 70, mint: "https://o.ex" },
            { amount: 30, mint: st },
          ],
          nm,
        ),
        st,
      );
    const sp = [
      { amount: 20, mint: EX },
      { amount: 0, mint: "https://MINT.example.com" },
      { amount: 50, mint: EX_C },
    ];
    is(storedMintSpelling(sp, EX), EX_C);
    const bm = (m: string, amount: number) => ({
      amount,
      mint: LSH.MintUrl.make(m),
    });
    const balList = [
      bm(EX_C, 100),
      bm(EX, 80),
      bm("https://mint.minibits.cash", 60),
      bm("https://foreign.example", 50),
    ];
    const send = (d: string, amount: number) =>
      LSH.planSendMint({
        balances: balList,
        isPreferredMint: isSpellingOf(d),
        amount,
      });
    is(send(EX, 40), "https://mint.minibits.cash");
    is(send("https://mint.minibits.cash/Bitcoin", 40), EX_C);
    is(send(EX, 70), EX_C);
    const mb = (m: string, a: number) =>
      new LSH.MintBalance({
        mint: LSH.MintUrl.make(m),
        amount: LSH.NonNegativeAmount.make(a),
      });
    const vis = visibleWalletBalances(
      new LSH.WalletBalances({
        total: LSH.NonNegativeAmount.make(700),
        spendable: LSH.NonNegativeAmount.make(500),
        perMint: [mb("http://localhost:3338", 500), mb(M1, 150), mb(M2, 50)],
      }),
      false,
    );
    eq(
      [vis.perMint.map((e) => e.mint), vis.total, vis.spendable],
      [[M1, M2], 200, 150],
    );
    const rmu = (def: string | null, ms: string[]) =>
      requestMintUrls({
        allowTestMints: false,
        defaultMintUrl: def,
        mainMintUrl: MAIN,
        mintUrls: ms,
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
    const key = (n: string) => TT.tokenProofsKey(tok(n));
    const mkT = (
      id: string,
      kind: "send" | "receive",
      status: LSH.TokenTransfer["status"],
      ex: Record<string, unknown> = {},
    ) =>
      Schema.decodeUnknownSync(LSH.TokenTransfer)(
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
    const taken = CT.takenTokenProofs(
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
      CT.takenTokenProofs(
        [failRx('{"_tag":"MintUnreachable","detail":"net"}')],
        [hand],
      ).has(key("handed")!),
      false,
    );
    is(
      CT.takenTokenProofs([failRx('{"_tag":"TokenAlreadySpent"}')], [hand]).has(
        key("handed")!,
      ),
      true,
    );
    eq(
      [
        CT.isShownDeferredReceive(dTr(I4, "pending", tok("d"), "sat")),
        CT.isShownDeferredReceive(dTr(I4, "pending", tok("d"), "usd")),
        CT.isShownDeferredReceive(dTr(I4, "done", tok("d"), "sat")),
      ],
      [true, false, false],
    );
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
      [...CT.sentTokenClaims([cl, fg, op, rt, rx], [outPr])],
      [
        [TT.tokenProofsKey(cl.tokenText), true],
        [TT.tokenProofsKey(fg.tokenText), false],
        [TT.tokenProofsKey(op.tokenText), false],
        [TT.tokenProofsKey(rt.tokenText), false],
      ],
    );
    const { payload, v4 } = reencodeCashuToken(tok("paid"));
    const sd = mkT(I1, "send", "done", { tokenText: v4 });
    is(
      getCashuTokenMessageInfo(
        payload,
        new Set(),
        true,
        CT.sentTokenClaims([sd], []),
      )?.sent,
      "claimed",
    );
    is(
      getCashuTokenMessageInfo(payload, CT.takenTokenProofs([sd], []))?.isValid,
      false,
    );
  });
  it("parses NUT-18 requests, matches status strictly by id, settles history, and publishes tokens", async () => {
    const nprof = (r = "wss://relay.example") =>
      nip19.nprofileEncode({ pubkey: PK, relays: r ? [r] : [] });
    const parse = (fields: Record<string, unknown>) =>
      PRM.parseCashuPaymentRequestMessage(
        `creqA${encodeBase64Url(encode({ a: 21, u: "sat", ...fields }))}`,
      );
    const np = nprof("wss://relay.damus.io");
    const R1 = PR.PaymentRequestId.make("req-1");
    const R2 = PR.PaymentRequestId.make("other");
    const reqMsg = PRM.buildCashuPaymentRequestMessage({
      amount: 21000,
      description: "Pay",
      mintUrls: [ME],
      recipientNprofile: np,
      requestId: R1,
    });
    mo(PRM.parseCashuPaymentRequestMessage(reqMsg), {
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
    mo(
      parse({
        t: [post, { t: "nostr", a: ex }],
        m: [ME],
        mp: true,
        sm: [
          { mn: "bolt12", mf: 1 },
          { mn: "bolt11", mf: 3 },
        ],
      }),
      {
        preferredTransport: "post",
        transportRelays: ["wss://relay.example"],
        mintsAdvisory: true,
        outsideMintFee: 3,
      },
    );
    mo(
      parse({
        t: [
          { t: "nostr", a: "bad" },
          { t: "nostr", a: ex },
        ],
        sm: [{ mn: "onchain", mf: 5 }, { mn: "bolt12" }],
      }),
      { preferredTransport: "nostr", transportNprofile: ex, outsideMintFee: 5 },
    );
    mo(parse({ t: [{ t: "nostr", a: ex, g: [["n", "04"]] }, post] }), {
      preferredTransport: "post",
      transportNprofile: null,
      transportPostUrl: post.a,
    });
    mo(parse({ t: [{ t: "nostr", a: ex, g: [["n", "04"]] }] }), {
      preferredTransport: null,
      transportNprofile: null,
    });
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
    mo(PRM.parseCashuPaymentRequestMessage(CREQB), {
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
        : PRM.buildCashuPaymentRequestMessage({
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
    const full: PRS.ReceivedSatByRequestId = new Map([[R1, 21]]);
    const stOf = (rows: ReturnType<typeof rw>[], rec = full) =>
      PRS.paymentRequestAnswersByRumorId(rows, rec).get("req") ?? "requested";
    const cases: readonly [
      "in" | "out",
      "in" | "out",
      string,
      PRS.ReceivedSatByRequestId,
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
    eq(
      [stOf(any, new Map()), stOf(any, new Map([[R1, 1]]))],
      ["requested", "paid"],
    );
    const inc = { content: pay(R1), direction: "in" as const };
    is(
      PRS.requestIdFulfilledBy(inc, [{ content: req(R1), direction: "out" }]),
      R1,
    );
    for (const [p, d] of [
      [inc, "in"],
      [{ ...inc, direction: "out" }, "out"],
      [{ ...inc, content: "cashuBfake" }, "out"],
    ] as const)
      is(
        PRS.requestIdFulfilledBy(p, [{ content: req(R1), direction: d }]),
        null,
      );
    type RecR = Parameters<typeof PRS.receivedSatByRequestId>[0][number];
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
      PRS.receivedSatByRequestId([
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
      eq(PRS.receivedSatByRequestId([rr("req-1", 21, ov)]), new Map());
    const txItem: TH.TransactionItem = {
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
      PRS.transactionRequestStatus(txItem, new Map([[R1, 19]]), new Set()),
      "pending",
    );
    is(
      PRS.transactionRequestStatus(txItem, new Map([[R1, 70]]), new Set()),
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
      Schema.decodeUnknownSync(LSH.StoredOperation)({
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
    const mRow = txR({
      status: "pending",
      mint: ME,
      detailsJson: '{"meltQuoteId":"quote-1"}',
    });
    mo(
      TH.buildTransactionHistory([mRow], [opR({ status: "unpaid" })])
        .transactions[0],
      { status: "error", hiddenReason: null },
    );
    const rxOp = opR({
      kind: "receive",
      status: "failed",
      quoteId: null,
      tokenText: "cashuBtok",
    });
    mo(
      TH.buildTransactionHistory(
        [txR({ id: LS.transactionIdForOperation(rxOp.id), direction: "in" })],
        [rxOp],
      ).transactions[0],
      {
        status: "ok",
        hiddenReason: null,
      },
    );
    const sdOp = opR({
      kind: "send",
      status: "done",
      quoteId: null,
      tokenText: "cashuBsent",
    });
    mo(
      TH.buildTransactionHistory(
        [txR({ id: LS.transactionIdForOperation(sdOp.id), status: "pending" })],
        [sdOp],
      ).transactions[0],
      {
        status: "pending",
      },
    );
    eq(
      TH.deriveDeclinedRequestIds([
        { content: CREQB, rumorId: "r1", createdAtSec: 1 },
        {
          content: PRM.buildLinkyPaymentRequestDeclineMessage("r1"),
          rumorId: "r2",
          createdAtSec: 2,
        },
      ]),
      new Set(["6feeecaf"]),
    );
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
          written: NO_WRITE,
        })),
        batches: [{ amount: 100, mint: ME, token: pTok, unit: "sat" }],
        contactId: ctId,
        contactNpub: ctNp,
        currentNpub: myNp,
        dependencies: {
          makeId: () => ids.shift() ?? "x",
          nowSec: () => 1_730_000_000,
        },
        enqueueOutbox: vi.fn<PUB.EnqueueOutbox>().mockImplementation((i) =>
          Promise.resolve(
            Exit.succeed(
              new L.EnqueueReceipt({
                jobId: L.OutboxJobId.make("j1"),
                ref: i.ref,
                rumorId: L.RumorId.make("12".repeat(32)),
                clientId:
                  i.op.draft.clientId ?? L.ClientId.make("token-client"),
                sentAt: sAt,
              }),
            ),
          ),
        ),
        logPayStep: vi.fn(),
        nostrMessagesLocal: [],
        pendingMessageId: null,
        sendPaymentNotice: vi
          .fn<PUB.SendPaymentNotice>()
          .mockImplementation((d) =>
            Promise.resolve(
              Exit.succeed(
                new L.PaymentNoticeReceipt({
                  rumorId: L.RumorId.make("34".repeat(32)),
                  clientId: d.clientId ?? L.ClientId.make("notice-client"),
                  sentAt: sAt,
                  recipientCopy: new L.WrapDelivery({
                    wrapId: L.WrapId.make("cc".repeat(32)),
                    acceptedBy: [L.RelayUrl.make("wss://relay.example")],
                    rejectedBy: [],
                  }),
                }),
              ),
            ),
          ),
        updateLocalNostrMessage: vi.fn(() => NO_WRITE),
      };
    };
    const a1 = mkArgs();
    let resW!: (o: WriteOutcome) => void;
    a1.appendLocalNostrMessage.mockReturnValue({
      id: "p1",
      written: new Promise<WriteOutcome>((r) => {
        resW = r;
      }),
    });
    const pub = PUB.publishCashuMessagePayment(a1);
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
    await expect(PUB.publishCashuMessagePayment(a2)).rejects.toThrow(
      "storage unavailable",
    );
    expect(a2.enqueueOutbox).not.toHaveBeenCalled();
    const a3 = mkArgs();
    a3.enqueueOutbox.mockResolvedValue(
      Exit.fail({ _tag: "LinkstrNotConfigured" }),
    );
    mo(await PUB.publishCashuMessagePayment(a3), {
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
    expect(TT.extractCashuTokenFromText(bdl)).toMatch(/^cashuA/);
    is(TT.isStandaloneCashuTokenMessage(bdl), true);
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
    is(TT.extractCashuTokenFromText(ofr), null);
    const raw = buildCashuToken();
    is(TT.extractCashuTokenFromText(`cashu://${raw}`), raw);
    is(TT.extractCashuTokenFromText(`web+cashu://${raw}`), raw);
    const { kv } = memoryKv();
    AA.markCashuAutoAcceptResolved(kv, { id: "row-1", rumorId: "rumor-1" });
    is(AA.readResolvedCashuAutoAcceptKeys(kv).has("rumor-1"), true);
    const mUrl = LSH.MintUrl.make(ME);
    const qId = LSH.QuoteId.make("q1");
    const mRes = (status: LSH.MeltResumeResult["status"]) =>
      new LSH.MeltResumeResult({
        quoteId: qId,
        mint: mUrl,
        operationId: LSH.OperationId.make("op1"),
        amount: LSH.Amount.make(40),
        status,
        receipt:
          status === "paid"
            ? new LSH.MeltReceipt({
                mint: mUrl,
                quoteId: qId,
                paidAmount: LSH.Amount.make(40),
                feeReserve: LSH.NonNegativeAmount.make(2),
                feePaid: LSH.NonNegativeAmount.make(0),
                changeAmount: LSH.NonNegativeAmount.make(2),
              })
            : null,
      });
    eq(meltTransactionPatch(mRes("paid")), { status: "ok", amount: 40 });
    eq(
      [
        meltTransactionPatch(mRes("pending")),
        meltTransactionPatch(mRes("unresolved")),
      ],
      [null, null],
    );
    const jRes = (o: unknown) =>
      new Response(JSON.stringify(o), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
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
    const spy = mockFix(4360500);
    await expect(
      LSH.fetchLnurlInvoiceForTarget(
        "fixed@lnbits.cz",
        4352,
        undefined,
        lnurlProxyFallback(null),
      ),
    ).resolves.toMatchObject({
      pr: "lnbc43605000p1inv",
    });
    is(
      new URL(String(spy.mock.calls[1]?.[0])).searchParams.get("amount"),
      "4360500",
    );
    vi.restoreAllMocks();
    mockFix(5000000);
    await expect(
      LSH.fetchLnurlInvoiceForTarget(
        "fixed@lnbits.cz",
        4352,
        undefined,
        lnurlProxyFallback(null),
      ),
    ).rejects.toThrow("Amount out of LNURL range");
    vi.restoreAllMocks();
    const k1 = "a".repeat(64);
    const nsec = nip19.nsecEncode(new Uint8Array(32).fill(3));
    const aSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jRes({ status: "OK" }));
    const prev = LA.parseLnurlAuthTarget(
      `https://example.com/lnurl-auth?tag=login&k1=${k1}&action=login`,
    )!;
    await LA.submitLnurlAuth({ nsec, preview: prev, proxyOrigin: () => "" });
    const id = L.identityFromNsec(nsec)!;
    const px = new URL(String(aSpy.mock.calls[0]?.[0]), "http://localhost");
    const call = new URL(px.searchParams.get("url") ?? "");
    const sig = signLnurlAuthChallenge({
      challenge: hexToBytes(k1),
      domain: "example.com",
      nostrSecretKey: id.secretKey,
    }).signatureHex;
    eq(
      [
        px.pathname,
        call.origin + call.pathname,
        call.searchParams.get("key"),
        call.searchParams.get("sig"),
      ],
      [
        "/api/lnurlp",
        "https://example.com/lnurl-auth",
        deriveLnurlAuthPublicKeyHex(id.secretKey, "example.com"),
        sig,
      ],
    );
    const { UR, UREncoder } =
      await import("@gandlaf21/bc-ur/dist/lib/es6/index.js");
    const big = `cashuB${"o2FtcGh0dHBzOi8vY2FzaHUuY3phdWNzYXRhdIGiYWlIAbqH8lOtAF9hcI".repeat(40)}`;
    const enc = new UREncoder(
      UR.fromBuffer(new Uint8Array(new TextEncoder().encode(big))),
      150,
      0,
    );
    const reader = await createAnimatedQrReader();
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
    const cfg = OF.onchainConfigFixture();
    const ADDR = OF.REGTEST_ADDRESS;
    const U = OF.onchainTransferUpdateFixture;
    const V = OF.onchainTransferViewFixture;
    const sendD: O.NewOnchainTransferDraft = {
      direction: "send",
      amount: 100_000,
      payoutAddress: ADDR,
    };
    const recvD: O.NewOnchainTransferDraft = {
      direction: "receive",
      amount: null,
      payoutAddress: "",
    };
    const nprof = nip19.nprofileEncode({ pubkey: me, relays: [] });
    const stored = (
      draft: O.NewOnchainTransferDraft,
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
          ? PRM.buildCashuPaymentRequestMessage({
              amount: o.reqAmt ?? null,
              mintUrls: [cfg.mintUrl],
              recipientNprofile: nprof,
              requestId: PR.PaymentRequestId.make(tid),
            })
          : null;
      Effect.runSync(
        repo.insert(
          O.planOnchainTransfer({
            draft,
            config: cfg,
            id: tid,
            nowSec: NOW,
            operator: op,
            userPaymentRequest: ur,
          })!.row,
        ),
      );
      if (o.up)
        Effect.runSync(
          repo.update(tid, {
            updateJson: OT.encodeTransferUpdateColumn(o.up(tid)),
          }),
        );
      const mp = (v?: number) =>
        new Map(v === undefined ? [] : [[PR.PaymentRequestId.make(tid), v]]);
      return O.onchainTransferView(Effect.runSync(repo.all)[0], op, {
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
    mo(
      stored(recvD, {
        up: (tid) => U(tid, { status: "fundsReceived", fee: 0, sendAmount: 1 }),
        reqAmt: 100_000,
        rec: 1,
      }),
      {
        phase: "waitingForEcash",
        anyAmount: false,
      },
    );
    is(O.newOnchainTransferProblem(sendD, cfg), null);
    is(
      O.newOnchainTransferProblem(
        { ...sendD, payoutAddress: OF.MAINNET_ADDRESS },
        cfg,
      ),
      "payoutAddressInvalid",
    );
    is(
      O.newOnchainTransferProblem({ ...sendD, payoutAddress: " " }, cfg),
      "payoutAddressMissing",
    );
    const ev = (author: L.Pubkey, c: OT.OnchainConfig, sec: number) => {
      const eid = L.EventId.make(sec.toString(16).padStart(64, "0"));
      const at = L.UnixSeconds.make(sec);
      const tags = [["d", OT.ONCHAIN_CONFIG_IDENTIFIER]];
      const { content } = OT.onchainConfigDraft(c);
      const event = new L.SignedPlainEvent({
        id: eid,
        pubkey: author,
        created_at: at,
        kind: 30078,
        tags,
        content,
        sig: "cd".repeat(64),
      });
      return new L.AppDataEvent({
        eventId: eid,
        author,
        identifier: OT.ONCHAIN_CONFIG_IDENTIFIER,
        tags,
        content,
        createdAt: at,
        event,
      });
    };
    const paused = OF.onchainConfigFixture({ paused: true });
    const oth = makeIdentity().pubkey;
    eq(
      O.newestOnchainConfig(
        [
          ev(op, cfg, 1),
          ev(oth, OF.onchainConfigFixture({ feeBasisPoints: 0 }), 3),
          ev(op, paused, 2),
        ],
        op,
      ),
      paused,
    );
    is(O.newestOnchainConfig([ev(oth, cfg, 1)], op), null);
    const tr = V();
    const dec = PR.decodePaymentRequest(
      O.onchainSendPaymentRequest(tr, cfg.mintUrl, op),
    );
    mo(dec, { amount: 101_000, unit: "sat", mints: [cfg.mintUrl], id: tr.id });
    eq(dec?.transports, [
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
      Effect.runSync(
        transfers.insert(
          O.planOnchainTransfer({
            draft: recvD,
            config: cfg,
            id: tid,
            nowSec: NOW,
            operator: peer,
            userPaymentRequest: "creqAuser",
          })!.row,
        ),
      );
      return {
        id: tid,
        transfers,
        row: () => Effect.runSync(transfers.byId(tid)),
        apply: (e: L.AppMessageReceived) =>
          applyOT(e, { operator: op, transfers, onUpdated: vi.fn() }),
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
    eq([b.row()?.updateJson, c.row()?.updateJson], [null, null]);
    const upd = msg(U(d.id, { depositAddress: ADDR }));
    const noS = {
      ...d.transfers,
      byId: (tid: LS.OnchainTransferId) =>
        Effect.map(
          d.transfers.byId(tid),
          (x) => x && { ...x, role: null, peerPubkey: null },
        ),
    };
    eq(await applyOT(upd, { operator: op, transfers: noS }), {
      ok: true,
      forNow: true,
    });
    is(d.row()?.depositAddress, null);
    eq(await applyOT(upd, { operator: op, transfers: d.transfers }), {
      ok: true,
    });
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
    eq(
      await Effect.runPromise(
        checkOnchainPayouts([done, newer, older, other], "bcrt1qshared", esp),
      ),
      [
        { id: older.id, check: { _tag: "found", txid: "first" } },
        { id: newer.id, check: { _tag: "notFound" } },
      ],
    );
    const item = (
      iid: string,
      sec: number,
      requestId: string,
      status: TH.TransactionItem["status"] = "ok",
    ): TH.TransactionItem => ({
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
    eq(withOnchainTransfers([item("pay", 20, tDone.id), same], [tDone]), [
      { kind: "transaction", item: same },
      { kind: "onchainTransfer", transfer: tDone },
    ]);
    const tRdy = V({ createdAtSec: 10, phase: "readyToSend" });
    const [ip, ie] = [
      item("p", 20, tRdy.id, "pending"),
      item("f", 15, tRdy.id, "error"),
    ];
    eq(withOnchainTransfers([ip, ie], [tRdy]), [
      { kind: "transaction", item: ip },
      { kind: "transaction", item: ie },
    ]);
  });
});
