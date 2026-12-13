// @vitest-environment jsdom
import * as LSH from "@linky-fit/linkshu";
import * as LS from "@linky-fit/linksync";
import { createCashuTokenId } from "@linky-fit/linky-core/lib/wallet";
import { npubCashServersFromEnv } from "@linky-fit/linky-core/platform";
import type * as Cmd from "@linky-fit/linky-core/state/linkshu";
import * as SW from "@linky-fit/linky-core/state/wallet";
import { createSecretKey } from "@linky-fit/linky-core/testing/index";
import * as U from "@linky-fit/linky-core/utils";
import { Effect, Result } from "effect";
import { nip19 } from "nostr-tools";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  localStorageKv as kv,
  withTabLockIfFree,
} from "../platform/browserStorage.web";
type Sp<S extends string> = S extends `${infer A} ${infer B}` ? A | Sp<B> : S;
function nulls<S extends string>(s: S): Record<Sp<S>, null>;
function nulls(s: string) {
  return Object.fromEntries(s.split(" ").map((k) => [k, null]));
}
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const nCalls = (fn: ReturnType<typeof vi.fn>, n: number) =>
  expect(fn).toHaveBeenCalledTimes(n);
const withObj = (fn: ReturnType<typeof vi.fn>, o: Record<string, unknown>) =>
  expect(fn).toHaveBeenCalledWith(expect.objectContaining(o));
const rfn = () => vi.fn<Cmd.ReceiveCashuToken>();
const afn = () => vi.fn<Cmd.AdoptPaidCashuQuote>();
const servers = npubCashServersFromEnv(undefined, undefined);
const oKey = (p: string) => `${p}.owner`;
const inboxKey = oKey(U.LOCAL_NPUB_CASH_CLAIM_INBOX_STORAGE_KEY_PREFIX);
const adoptKey = oKey(U.LOCAL_NPUB_CASH_ADOPTING_QUOTES_STORAGE_KEY_PREFIX);
const mint = LSH.MintUrl.make("https://mint.example");
const opId = LSH.OperationId.make("AQEBAQEBAQEBAQEBAQEBAQ");
const sat = LSH.CurrencyUnit.make("sat");
const a21 = LSH.Amount.make(21);
const claimed = "cashuBclaimedonce";
const nsec = nip19.nsecEncode(createSecretKey(1));
const uq = {
  quoteId: "upstream-quote-1",
  mintUrl: mint,
  amount: 21,
  request: "lnbc210n1upstream",
  paidAt: 1_700_000_000,
  state: "PAID",
};
const qId = LSH.QuoteId.make(uq.quoteId);
const recOk = Result.succeed(
  new LSH.ReceiveReceipt({
    operationId: opId,
    tokenText: LSH.TokenText.make("cashuBresigned"),
    mint,
    unit: sat,
    amount: a21,
  }),
);
const lockErr = Result.fail(
  new LSH.CounterLockTimeout({
    mint,
    unit: sat,
    keysetId: LSH.KeysetId.make("00ad268c4d1f5826"),
  }),
);
const topupOk = Result.succeed(
  new LSH.TopupReceipt({
    operationId: opId,
    tokenText: LSH.TokenText.make("cashuBminted"),
    mint,
    amount: a21,
    quoteId: qId,
  }),
);
const issuedErr = Result.fail(
  new LSH.QuoteAlreadyIssued({ quoteId: qId, mint }),
);
const inProgErr = Result.fail(new LSH.QuoteInProgress({ quoteId: qId, mint }));
const mintedOp = new LSH.StoredOperation({
  ...nulls(
    "keysetId feeReserve inputsTotal invoice sourceMint expiresAt tokenText error",
  ),
  id: opId,
  kind: "topup",
  status: "done",
  mint,
  unit: sat,
  amount: a21,
  quoteId: qId,
  counter: 0,
  locked: false,
  createdAt: LSH.UnixSeconds.make(1_700_000_000),
});
const stubFetch = (fn: (u: string) => Response) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: string) => fn(u)),
  );
const stubClaim = (tokens: readonly string[] = [claimed]) => {
  let sent = false;
  stubFetch((u) => {
    if (!u.includes("/api/v1/claim"))
      return new Response(null, { status: 404 });
    const body = sent ? {} : { data: { tokens } };
    sent = true;
    return new Response(JSON.stringify(body), { status: 200 });
  });
};
const stubQuote = () =>
  stubFetch((u) => {
    const { origin, pathname } = new URL(u);
    if (pathname !== "/api/v2/wallet/quotes")
      return new Response("{}", { status: 200 });
    return new Response(
      JSON.stringify({
        data: { quotes: origin === servers.serverUrl ? [uq] : [] },
      }),
      { status: 200 },
    );
  });
const mkClaim = (
  o: {
    adopt?: Cmd.AdoptPaidCashuQuote;
    readTopup?: Cmd.ReadCashuTopupOperation;
    receive?: Cmd.ReceiveCashuToken;
    rows?: Map<string, U.LoggedPaymentEventParams>;
  } = {},
) => {
  const rows = o.rows ?? new Map<string, U.LoggedPaymentEventParams>();
  const writeRow = vi.fn(
    async (e: U.LoggedPaymentEventParams) => (
      rows.set(e.transactionId, e),
      true
    ),
  );
  const onReceived = vi.fn();
  const pushToast = vi.fn<(m: string) => void>();
  const copyText = vi.fn<(v: string) => Promise<void>>(async () => undefined);
  const offers: string[] = [];
  const cmds = SW.makeNpubCashCommands({
    adoptingQuotes: SW.makeNpubCashAdoptingQuotes(kv, oKey),
    allowTestMints: true,
    currentNpub: "npub-test",
    currentNsec: nsec,
    isWalletBusy: () => false,
    kv,
    linkshu: {
      adoptPaidCashuQuote: o.adopt ?? afn(),
      readCashuTopupOperation: o.readTopup ?? (async () => null),
      receiveCashuToken: o.receive ?? rfn(),
    },
    logPaymentEvent: () => undefined,
    writePaymentRow: writeRow,
    ops: SW.makeWalletOps(() => {}),
    ownerKey: oKey,
    servers,
    session: SW.makeNpubCashSession(),
    withTabLockIfFree,
  });
  const run = async (n = 1) => {
    for (let i = 0; i < n; i++) {
      localStorage.removeItem(
        oKey(U.LOCAL_NPUB_CASH_CLAIM_LAST_ATTEMPT_STORAGE_KEY_PREFIX),
      );
      await cmds.claim(
        { fast: false },
        {
          onReceived,
          onReceiveFailed: () => undefined,
          onUnsaved: (tok) => (
            offers.push(tok),
            pushToast("npubCashClaimUnsaved"),
            void copyText(tok)
          ),
        },
      );
    }
  };
  return { copyText, offers, onReceived, pushToast, rows, run, writeRow };
};
const inbox = () => U.readClaimInbox(kv, inboxKey);
const setQuotaErr = (pred: (k: string) => boolean) => {
  const orig = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
    this: Storage,
    k: string,
    v: string,
  ) {
    if (pred(k)) throw new DOMException("quota", "QuotaExceededError");
    orig.call(this, k, v);
  });
};
beforeAll(() => vi.stubGlobal("__APP_VERSION__", "test"));
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.stubGlobal("__APP_VERSION__", "test");
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: undefined,
  });
});
describe("npub.cash claim & inbox", () => {
  it("serializes via Web Lock, retries timeout, recovers inbox, drops deferrals, and handles quota", async () => {
    const held = new Set<string>();
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        query: async () => ({ held: [], pending: [] }),
        request: async (
          name: string,
          _o: { ifAvailable: true },
          cb: (l: { name: string } | null) => Promise<void> | undefined,
        ) => {
          if (held.has(name)) return cb(null);
          held.add(name);
          try {
            return await cb({ name });
          } finally {
            held.delete(name);
          }
        },
      },
    });
    stubClaim();
    let done = () => {};
    const slow = vi.fn<Cmd.ReceiveCashuToken>(
      () => new Promise((r) => (done = () => r(recOk))),
    );
    const pA = mkClaim({ receive: slow }).run();
    await mkClaim({ receive: slow }).run();
    eq(
      vi
        .mocked(fetch)
        .mock.calls.filter(([u]) => String(u).includes("/api/v1/claim")).length,
      1,
    );
    eq(
      localStorage.getItem(
        oKey(U.LOCAL_NPUB_CASH_CLAIM_LOCK_STORAGE_KEY_PREFIX),
      ),
      null,
    );
    await vi.waitFor(() => nCalls(slow, 1));
    done();
    await pA;
    eq(inbox(), []);
    stubClaim();
    const retry = rfn()
      .mockResolvedValueOnce(lockErr)
      .mockResolvedValueOnce(recOk);
    const h = mkClaim({ receive: retry });
    await h.run();
    eq(inbox(), [claimed]);
    await h.run();
    eq([retry.mock.calls.map(([t]) => t), inbox()], [[claimed, claimed], []]);
    stubClaim([]);
    U.addToClaimInbox(kv, inboxKey, [claimed]);
    const closed = rfn().mockResolvedValue(recOk);
    await mkClaim({ receive: closed }).run();
    expect(closed).toHaveBeenCalledWith(claimed, { automatic: true });
    eq(inbox(), []);
    stubClaim();
    await mkClaim({
      receive: rfn().mockResolvedValue(
        Result.fail(
          new LSH.ReceiveDeferred({ mint, operationId: opId, amount: a21 }),
        ),
      ),
    }).run();
    eq(inbox(), []);
    setQuotaErr((k) => k.startsWith(inboxKey));
    stubClaim();
    const okR = rfn().mockResolvedValue(recOk);
    const hOk = mkClaim({ receive: okR });
    await hOk.run();
    eq(
      okR.mock.calls.map(([t]) => t),
      [claimed],
    );
    nCalls(hOk.pushToast, 0);
    stubClaim();
    const qR = rfn()
      .mockResolvedValueOnce(lockErr)
      .mockResolvedValueOnce(recOk);
    const hQ = mkClaim({ receive: qR });
    await hQ.run();
    nCalls(hQ.pushToast, 1);
    eq(hQ.offers, [claimed]);
    expect(hQ.copyText).toHaveBeenCalledWith(claimed);
    await hQ.run();
    eq(
      qR.mock.calls.map(([t]) => t),
      [claimed, claimed],
    );
    nCalls(hQ.pushToast, 1);
  });
  it("sweeps paid quotes: retries, adopts, settles external, orders row->mark->announce, retries failed rows", async () => {
    stubQuote();
    const a1 = afn()
      .mockResolvedValueOnce(inProgErr)
      .mockResolvedValue(topupOk);
    const s1 = mkClaim({ adopt: a1 });
    await s1.run();
    nCalls(s1.writeRow, 0);
    await s1.run();
    nCalls(a1, 2);
    withObj(s1.writeRow, {
      status: "ok",
      method: "lightning_address",
      amount: 21,
    });
    nCalls(s1.onReceived, 1);
    localStorage.clear();
    const a2 = afn()
      .mockResolvedValueOnce(inProgErr)
      .mockResolvedValue(issuedErr);
    const s2 = mkClaim({ adopt: a2, readTopup: async () => mintedOp });
    await s2.run(3);
    nCalls(a2, 2);
    nCalls(s2.writeRow, 1);
    withObj(s2.onReceived, { operationId: opId, method: "lightning_address" });
    localStorage.clear();
    const a3 = afn().mockResolvedValue(issuedErr);
    const s3 = mkClaim({ adopt: a3 });
    await s3.run(2);
    nCalls(a3, 1);
    nCalls(s3.writeRow, 0);
    nCalls(s3.onReceived, 0);
    localStorage.clear();
    const marks = SW.makeNpubCashAdoptingQuotes(kv, oKey);
    const s4 = mkClaim({ adopt: afn().mockResolvedValue(topupOk) });
    s4.writeRow.mockImplementation(
      async () => (eq(marks.isReported(mint, uq.quoteId), false), true),
    );
    s4.onReceived.mockImplementation(() =>
      eq(marks.isReported(mint, uq.quoteId), true),
    );
    await s4.run(2);
    nCalls(s4.writeRow, 1);
    nCalls(s4.onReceived, 1);
    eq(localStorage.getItem(adoptKey), null);
    localStorage.clear();
    const rows = new Map<string, U.LoggedPaymentEventParams>();
    const fail = mkClaim({ adopt: afn().mockResolvedValue(topupOk), rows });
    fail.writeRow.mockResolvedValue(false);
    await fail.run();
    nCalls(fail.onReceived, 0);
    eq(marks.isReported(mint, uq.quoteId), false);
    const next = mkClaim({
      adopt: afn().mockResolvedValue(issuedErr),
      readTopup: async () => mintedOp,
      rows,
    });
    await next.run(2);
    eq(rows.size, 1);
    nCalls(next.writeRow, 1);
    nCalls(next.onReceived, 1);
    eq(localStorage.getItem(adoptKey), null);
  });
  it("merges concurrent claim inbox writes/removes and handles quota errors", () => {
    const interleave = (other: () => void) => {
      const { setItem, removeItem } = Storage.prototype;
      let pending: (() => void) | null = other;
      const fire = () => {
        const fn = pending;
        pending = null;
        vi.restoreAllMocks();
        fn?.();
      };
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
        this: Storage,
        k: string,
        v: string,
      ) {
        fire();
        setItem.call(this, k, v);
      });
      vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (
        this: Storage,
        k: string,
      ) {
        fire();
        removeItem.call(this, k);
      });
    };
    interleave(() => U.addToClaimInbox(kv, inboxKey, ["cashuBtabB"]));
    eq(U.addToClaimInbox(kv, inboxKey, ["cashuBtabA"]), []);
    eq([...inbox()].sort(), ["cashuBtabA", "cashuBtabB"]);
    localStorage.clear();
    U.addToClaimInbox(kv, inboxKey, ["cashuBreceived"]);
    interleave(() => U.addToClaimInbox(kv, inboxKey, ["cashuBclaimed"]));
    U.removeFromClaimInbox(kv, inboxKey, "cashuBreceived");
    eq(inbox(), ["cashuBclaimed"]);
    localStorage.clear();
    setQuotaErr(() => true);
    eq(
      [U.addToClaimInbox(kv, inboxKey, ["cashuBrefused"]), inbox()],
      [["cashuBrefused"], []],
    );
  });
});
describe("paymentLog", () => {
  type Tx = Pick<LS.TransactionsRepository, "byId" | "insert" | "update">;
  const ownerId = LS.OwnerId.orThrow("AAAAAAAAAAAAAAAAAAAAAA");
  const mkLog = (insert: Tx["insert"], o: Partial<Tx> = {}) =>
    SW.makePaymentLog({
      kv,
      ownerId,
      transactions: {
        byId: () => Effect.succeed(null),
        insert,
        update: () => Effect.void,
        ...o,
      },
    });
  const build = (
    createdAtSec: number,
    event: Parameters<typeof SW.buildTransactionInsertPayload>[0]["event"],
  ) => SW.buildTransactionInsertPayload({ createdAtSec, event });
  it("normalizes payloads, merges repeated writes, reports failures, and migrates legacy entries", async () => {
    eq(
      build(123, {
        amount: 21,
        details: {
          acceptedToken: "g",
          lightningInvoice: "lnbc1",
          rawToken: "r",
          requestId: "r1",
          requestText: "big",
          unknownContactId: "u:p",
          usedInputTokens: ["u"],
        },
        direction: "out",
        fee: 1,
        method: "unknown",
        note: "  coffee  ",
        phase: "swap",
        status: "ok",
      }),
      {
        amount: 21,
        createdAtSec: 123,
        direction: "out",
        fee: 1,
        method: "cashu_emit",
        note: "coffee",
        status: "ok",
        detailsJson: JSON.stringify({
          requestId: "r1",
          lightningInvoice: "lnbc1",
          usedTokenIds: [createCashuTokenId("u")],
          gainedTokenIds: [createCashuTokenId("g")],
        }),
      },
    );
    expect(
      build(456, {
        amount: 40,
        details: { lightningInvoice: "lnbc1", meltQuoteId: "q1" },
        direction: "out",
        method: "lightning_invoice",
        mint,
        phase: "melt",
        status: "ok",
      }),
    ).toMatchObject({
      status: "pending",
      detailsJson: JSON.stringify({
        lightningInvoice: "lnbc1",
        meltQuoteId: "q1",
      }),
    });
    const st = (error: string) =>
      build(789, { direction: "out", error, status: "error" }).status;
    eq(
      [st("Insufficient balance"), st("Invalid amount"), st("Mint offline")],
      ["declined", "declined", "error"],
    );
    const insert = vi.fn<Tx["insert"]>(() => Effect.void);
    const update = vi.fn<Tx["update"]>(() => Effect.void);
    const txId = LS.transactionIdForRequest("request-1");
    const existing: LS.TransactionStoredRow = {
      ...nulls(
        "amount fee method note iconKind contactId mint unit error pendingLabel",
      ),
      id: txId,
      ownerId,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      createdAtSec: 100,
      direction: "out",
      status: "ok",
      detailsJson: JSON.stringify({ requestId: "r" }),
    };
    mkLog(insert, {
      byId: () => Effect.succeed(existing),
      update,
    }).logPaymentEvent({
      direction: "out",
      details: { lightningInvoice: "lnbc1" },
      method: "cashu_chat",
      phase: "publish",
      status: "ok",
      transactionId: txId,
    });
    await new Promise((r) => setTimeout(r, 0));
    nCalls(insert, 0);
    expect(update).toHaveBeenCalledWith(txId, {
      createdAtSec: 100,
      direction: "out",
      method: "cashu_chat",
      detailsJson: JSON.stringify({
        requestId: "r",
        lightningInvoice: "lnbc1",
      }),
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    eq(
      await mkLog(() => Effect.die(new Error("down"))).writePaymentRow({
        direction: "in",
        method: "lightning_address",
        status: "ok",
        transactionId: txId,
      }),
      false,
    );
    const legacyKey = `${U.LOCAL_PAYMENT_EVENTS_STORAGE_KEY_PREFIX}.${ownerId}`;
    localStorage.setItem(
      legacyKey,
      JSON.stringify([
        {
          ...nulls("contactId error fee"),
          amount: 120,
          createdAtSec: 456,
          direction: "in",
          id: "legacy-valid",
          method: "cashu_receive",
          mint,
          phase: "receive",
          status: "ok",
          unit: "sat",
        },
        { createdAtSec: "invalid", direction: "in", status: "ok" },
      ]),
    );
    mkLog(insert).migrateLegacyPaymentEvents();
    expect(insert).toHaveBeenCalledExactlyOnceWith({
      id: expect.any(String),
      amount: 120,
      createdAtSec: 456,
      direction: "in",
      method: "cashu_receive",
      mint,
      status: "ok",
      unit: "sat",
    });
    eq(localStorage.getItem(`${legacyKey}.migratedToEvolu.v2`), "1");
  });
});
