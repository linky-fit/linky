import * as C from "@cashu/cashu-ts";
import { Deferred, Effect, Exit, Fiber, Layer, type Scope } from "effect";
import { TestClock } from "effect/testing";
import * as D from "./domain";
import * as Core from "./internal/core";
import { autoswapRecords, topupRecords } from "./internal/flows";
import * as M from "./melt";
import * as H from "./testing/harness";

const { amt, nn, mUrl, qId, inv: mkInv, ksId, unix, runP, proof: P } = H;
const mint = H.TEST_MINT;
const cKey = H.counterKeyOf(mint);
const now = () => Math.floor(Date.now() / 1000);
type QS = "UNPAID" | "PAID" | "ISSUED";
const detC = (o?: C.OutputType) =>
  o?.type === "deterministic" ? o.counter : -1;

describe("Melt", () => {
  const invoice = mkInv("lnbc1fakeinvoice");
  const draft = new M.MeltDraft({ mint, invoice });
  const psA = [P(4, "a1"), P(2, "a2")];
  const psB = [P(8, "b1")];
  const chg1 = [P(1, "chg")];
  const LEGACY = "linkshu.pendingMelt.";
  const qRes = (o?: Partial<C.MeltQuoteBolt11Response>) =>
    H.meltQuoteRes({
      quote: "quote-1",
      amount: C.Amount.from(10),
      fee_reserve: C.Amount.from(2),
      expiry: now() + 600,
      request: invoice,
      ...o,
    });
  const mRes = (
    state: C.MeltQuoteState,
    change: C.Proof[] = [],
  ): C.MeltProofsResponse<C.MeltQuoteBolt11Response> => ({
    quote: qRes({ state, payment_preimage: state === "PAID" ? "00" : null }),
    change,
    outputData: [],
  });
  const sw13 = (): C.SendResponse => ({
    keep: [P(1, "k1")],
    send: [P(8, "m1"), P(4, "m2"), P(1, "m3")],
  });
  const mk = (
    a: {
      keysets?: C.Keyset[];
      selectProofsToSend?: Core.LoadedWallet["selectProofsToSend"] | undefined;
      quote?: Partial<C.MeltQuoteBolt11Response>;
      send?: () => Promise<C.SendResponse>;
      melt?:
        | C.MeltQuoteState
        | ((c: {
            quoteId: string;
            secrets: string[];
            counter: number;
          }) => Promise<C.MeltProofsResponse<C.MeltQuoteBolt11Response>>);
      check?:
        | C.MeltQuoteState
        | Partial<C.MeltQuoteBolt11Response>
        | (() => Promise<C.MeltQuoteBolt11Response>);
      restore?:
        | C.Proof[]
        | { proofs: C.Proof[]; lastCounterWithSignature?: number };
      storage?: H.Storage;
    } = {},
  ) => {
    const sendCalls: Array<{ amount: number; secrets: string[] }> = [];
    const meltCalls: Array<{
      quoteId: string;
      secrets: string[];
      counter: number;
    }> = [];
    const checkCalls: string[] = [];
    const quoteCalls: Array<{ invoice: string; amountMsat: unknown }> = [];
    const wallet = H.fakeWallet({
      keyChain: H.fakeKeyChain(a.keysets),
      selectProofsToSend:
        a.selectProofsToSend ??
        ((ps) => ({
          keep: [],
          send: ps.map((e) => P(C.Amount.from(e.amount).toNumber(), e.secret)),
        })),
      checkProofsStates: H.answerProofStates(),
      send: (v, ps) => (
        sendCalls.push({
          amount: typeof v === "number" ? v : -1,
          secrets: ps.map((e) => e.secret),
        }),
        a.send ? a.send() : Promise.resolve(sw13())
      ),
      restore: async () => {
        if (!a.restore) throw new Error("no restore");
        return Array.isArray(a.restore) ? { proofs: a.restore } : a.restore;
      },
      createMeltQuoteBolt11: async (i, amountMsat) => (
        quoteCalls.push({ invoice: i, amountMsat }),
        qRes(a.quote)
      ),
      checkMeltQuoteBolt11: async (q) => {
        checkCalls.push(typeof q === "string" ? q : q.quote);
        const c = a.check;
        if (typeof c === "function") return c();
        if (typeof c === "string") return qRes({ state: c });
        if (c) return qRes(c);
        throw new Error("no check");
      },
      meltProofsBolt11: async (mq, ps, _c, out) => {
        const c = {
          quoteId: mq.quote,
          secrets: ps.map((e) => e.secret),
          counter: detC(out),
        };
        meltCalls.push(c);
        if (typeof a.melt === "function") return a.melt(c);
        if (a.melt) return mRes(a.melt);
        throw new Error("no melt");
      },
    });
    const r = H.makeSvcRunner(M.Melt, M.Melt.layerWithoutDependencies, {
      wallet,
      storage: a.storage,
    });
    const go = async (seeds = [psA, psB], d = draft) => {
      for (const ps of seeds) await r.seed(mint, ps);
      return {
        receipt: await r.callRes((m) => m.melt(d)),
        proofs: await r.proofs(),
        ops: await r.ops(),
        counter: await r.kvGet(cKey),
      };
    };
    return {
      ...r,
      sendCalls,
      meltCalls,
      checkCalls,
      quoteCalls,
      go,
      goOk: async (seeds = [psA, psB], d = draft) => {
        const out = await go(seeds, d);
        assert(out.receipt._tag === "Success");
        return { ...out, ok: out.receipt.success };
      },
      goErr: async (seeds = [psA, psB], d = draft) => {
        const out = await go(seeds, d);
        assert(out.receipt._tag === "Failure");
        return { ...out, err: out.receipt.failure };
      },
      resume: () => r.call((m) => m.resumePending),
    };
  };
  const interrupt = async (storage: H.Storage) => {
    const { err } = await mk({
      melt: H.failNet,
      check: H.failNet,
      storage,
    }).goErr();
    expect(err._tag).toBe("PaymentPending");
  };

  it("handles quotes, happy path, failures, collisions, grace window, leases, cost/maxTotal, and resumePending", async () => {
    expect([0, -3, 1, 2, 3, 4, 5, 1000].map(Core.blankOutputCount)).toEqual([
      0, 0, 1, 1, 2, 2, 3, 10,
    ]);
    const amountless = new M.MeltDraft({ mint, invoice, amount: amt(10) });
    const hq = mk();
    expect((await hq.call((m) => m.quote(amountless))).amount).toBe(10);
    expect(hq.quoteCalls).toEqual([{ invoice, amountMsat: 10_000 }]);
    expect(
      await mk({ quote: { amount: C.Amount.from(11) } }).callErr((m) =>
        m.quote(amountless),
      ),
    ).toMatchObject({ _tag: "MintRejected", mint });

    const s = H.freshStorage();
    const h = mk({
      storage: s,
      melt: async () => {
        const op = H.onlyOp(await runP(s.operations.loadAll), "melt");
        expect(op).toMatchObject({
          status: "pending",
          quoteId: "quote-1",
          amount: 10,
          feeReserve: 2,
          inputsTotal: 13,
          counter: 66,
        });
        expect(H.secsIn(await runP(s.proofs.all), "held")).toEqual([
          "m1",
          "m2",
          "m3",
        ]);
        return mRes("PAID", chg1);
      },
    });
    const r = await h.goOk();
    expect(r.ok).toMatchObject({
      paidAmount: 10,
      feeReserve: 2,
      feePaid: 2,
      changeAmount: 1,
    });
    expect(H.onlyOp(r.ops, "melt").status).toBe("paid");
    expect(r.counter).toBe("68");
    expect(h.meltCalls).toEqual([
      { quoteId: "quote-1", secrets: ["m1", "m2", "m3"], counter: 66 },
    ]);
    expect(H.secsIn(r.proofs, "available")).toEqual(["chg", "k1"]);
    H.noSecrets(h.events, "cashu", "lnbc");

    expect((await mk().goErr([psB])).err).toMatchObject({
      _tag: "InsufficientFunds",
      required: 12,
      available: 8,
    });
    expect((await mk({ quote: { expiry: 1000 } }).goErr()).err._tag).toBe(
      "QuoteExpired",
    );

    const sBusy = H.freshStorage();
    let lockBusy = false;
    const booked = Deferred.makeUnsafe<void>();
    const hBusy = mk({
      storage: {
        ...sBusy,
        kv: {
          ...sBusy.kv,
          tryAcquireLease: (k, ttl) =>
            lockBusy ? Effect.succeed(null) : sBusy.kv.tryAcquireLease(k, ttl),
        },
        proofs: {
          ...sBusy.proofs,
          write: (b) =>
            Effect.tap(sBusy.proofs.write(b), () =>
              b.insert?.some((p) => p.state === "held")
                ? Effect.sync(() => Deferred.doneUnsafe(booked, Exit.void))
                : Effect.void,
            ),
        },
      },
      send: () => ((lockBusy = true), Promise.resolve(sw13())),
    });
    await hBusy.seed(mint, [...psA, ...psB]);
    const rBusy = await hBusy.run(
      H.onClock(
        Effect.gen(function* () {
          const f = yield* Effect.forkChild(
            Effect.result(Effect.flatMap(M.Melt, (m) => m.melt(draft))),
          );
          yield* Deferred.await(booked);
          return {
            ops: yield* sBusy.operations.loadAll,
            ps: yield* sBusy.proofs.loadUnspent,
            res: yield* H.runOnTestClock(Fiber.join(f), "1 second"),
          };
        }),
        "1000 seconds",
      ),
    );
    assert(rBusy.res._tag === "Failure");
    expect(H.onlyOp(rBusy.ops, "melt")).toMatchObject({
      status: "pending",
      counter: null,
    });
    expect([H.amountIn(rBusy.ps, "held"), rBusy.res.failure._tag]).toEqual([
      13,
      "CounterLockTimeout",
    ]);

    const hSpent = mk({
      melt: async () => (
        await hSpent.seed(mint, chg1, "spent"),
        mRes("PAID", chg1)
      ),
    });
    expect(H.stateOf((await hSpent.go()).proofs, "chg")).toBe("spent");

    const hCol = mk({
      melt: (c) =>
        c.counter < 100
          ? H.failMint(11005, "outputs have already been signed")
          : Promise.resolve(mRes("PAID", chg1)),
      restore: { proofs: [], lastCounterWithSignature: 99 },
    });
    const rCol = await hCol.goOk();
    expect([hCol.meltCalls.map((c) => c.counter), rCol.counter]).toEqual([
      [66, 100],
      "102",
    ]);

    const rRej = await mk({
      melt: () => H.failMint(20003, "unable to pay"),
    }).goErr();
    expect(rRej.err).toMatchObject({ _tag: "MintRejected", code: 20003 });
    expect(H.secsIn(rRej.proofs, "available")).toEqual([
      "k1",
      "m1",
      "m2",
      "m3",
    ]);
    expect(
      (await mk({ melt: "PENDING", check: "PAID", restore: chg1 }).goOk()).ok,
    ).toMatchObject({ feePaid: 2, changeAmount: 1 });
    expect(
      (await mk({ melt: H.failNet, check: "UNPAID" }).goErr()).err._tag,
    ).toBe("PaymentPending");

    let [reach, drop] = [() => {}, () => {}];
    const melting = new Promise<void>((res) => (reach = res));
    const resp = new Promise<never>(
      (_, rej) => (drop = () => rej(new TypeError("fetch failed"))),
    );
    const hPast = mk({ melt: () => (reach(), resp), check: "UNPAID" });
    await hPast.seed(mint, [...psA, ...psB]);
    const rPast = await hPast.run(
      H.onClock(
        Effect.gen(function* () {
          const f = yield* Effect.forkChild(
            Effect.result(Effect.flatMap(M.Melt, (m) => m.melt(draft))),
          );
          yield* Effect.promise(() => melting);
          yield* TestClock.adjust("121 seconds");
          drop();
          return yield* Fiber.join(f);
        }),
        "1000 seconds",
      ),
    );
    assert(rPast._tag === "Failure");
    expect(rPast.failure._tag).toBe("PaymentFailed");
    expect(H.amountIn(await hPast.proofs(), "available")).toBe(14);

    const sDup = H.freshStorage();
    await mk({ storage: sDup, melt: H.failNet, check: "UNPAID" }).go();
    const hRetry = mk({ storage: sDup, melt: "PAID", check: "UNPAID" });
    const dupD = new M.MeltDraft({ ...draft, quoteId: qId("quote-1") });
    expect((await hRetry.goErr([[P(16, "c1")]], dupD)).err._tag).toBe(
      "PaymentFailed",
    );
    expect(hRetry.sendCalls).toEqual([]);

    const sLease = H.freshStorage();
    const hRes = mk({ storage: sLease, check: "UNPAID" });
    const resumed: M.MeltResumeResult[] = [];
    const rLease = await mk({
      storage: {
        ...sLease,
        operations: {
          ...sLease.operations,
          insert: (op) =>
            Effect.tap(sLease.operations.insert(op), () =>
              Effect.promise(() =>
                hRes.resume().then((x) => resumed.push(...x)),
              ),
            ),
        },
      },
      melt: async () => mRes("PAID", chg1),
    }).goOk();
    expect([
      rLease.ok.paidAmount,
      hRes.checkCalls,
      resumed.map((x) => x.status),
    ]).toEqual([10, [], ["pending"]]);

    const hCost = mk({ keysets: [H.feeKeyset(100)] });
    await hCost.seed(mint, [...psA, ...psB]);
    const q1 = new M.MeltQuote({
      quoteId: qId("quote-1"),
      mint,
      amount: amt(10),
      feeReserve: nn(2),
      expiresAt: null,
    });
    expect(await hCost.call((m) => m.cost(q1))).toMatchObject({
      inputFee: 2,
      maxTotal: 14,
    });
    const mkMax = (sel?: Core.LoadedWallet["selectProofsToSend"]) =>
      mk({
        keysets: [H.feeKeyset(100)],
        selectProofsToSend: sel,
        send: async () => ({ keep: [], send: sw13().send }),
        melt: "PAID",
      });
    const maxD = (n: number) =>
      new M.MeltDraft({ mint, invoice, maxTotal: amt(n) });
    expect((await mkMax().goErr([psA, psB], maxD(13))).err).toMatchObject({
      _tag: "MaxTotalExceeded",
      total: 14,
    });
    const badSel = () => {
      throw new Error("No keyset found");
    };
    expect((await mkMax(badSel).goErr([psA, psB], maxD(14))).err._tag).toBe(
      "PaymentFailed",
    );
    expect((await mkMax().goOk([psA, psB], maxD(14))).ok).toMatchObject({
      paidAmount: 10,
      feePaid: 3,
      swapFee: 1,
    });

    const s1 = H.freshStorage();
    await interrupt(s1);
    const res1 = await mk({
      storage: s1,
      check: "PAID",
      restore: chg1,
    }).resume();
    expect(res1[0]).toMatchObject({
      status: "paid",
      receipt: { paidAmount: 10, feePaid: 2, changeAmount: 1 },
    });
    const s2 = H.freshStorage();
    await interrupt(s2);
    const p2 = H.onlyOp(await runP(s2.operations.loadAll), "melt");
    await runP(
      s2.operations.insert(new D.NewOperation({ ...p2, counter: null })),
    );
    expect(await mk({ storage: s2, check: "PAID" }).resume()).toMatchObject([
      { status: "pending" },
    ]);
    const s3 = H.freshStorage();
    await interrupt(s3);
    const r3 = await mk({ storage: s3, check: H.failNet }).run(
      H.onClock(
        Effect.flatMap(M.Melt, (m) => m.resumePending),
        "48 hours",
      ),
    );
    expect(r3[0]).toMatchObject({ status: "unresolved" });
    const s4 = H.freshStorage();
    await H.putLegacy(s4, LEGACY, mint, "quote-1", {
      quoteId: "quote-1",
      mint,
      unit: "sat",
      keysetId: H.KEYSET_HEX,
      invoice,
      amount: 10,
      feeReserve: 2,
      inputsTotal: 13,
      expiresAt: null,
      createdAt: now() - 60,
      blankCounter: 66,
    });
    const res4 = await mk({
      storage: s4,
      check: "PAID",
      restore: chg1,
    }).resume();
    expect(res4[0]).toMatchObject({
      status: "paid",
      receipt: { changeAmount: 1 },
    });
    expect(await runP(s4.kv.listKeys(LEGACY))).toEqual([]);
    expect(
      await mk({ check: { request: "lnbc1another" } }).callErr((m) =>
        m.melt(dupD),
      ),
    ).toMatchObject({
      _tag: "MintRejected",
      detail: "melt quote does not match invoice",
    });
    const upperD = new M.MeltDraft({
      mint,
      invoice: mkInv(invoice.toUpperCase()),
      quoteId: qId("quote-1"),
    });
    expect(
      (await mk({ melt: "PAID", check: {} }).goOk([psA, psB], upperD)).ok
        .paidAmount,
    ).toBe(10);
  });
});

describe("Autoswap", () => {
  const [srcMint, tgtMint] = [
    mUrl("https://source.example"),
    mUrl("https://target.example"),
  ];
  const inv = "lnbc1pexampleinvoice";
  const qid = "target-quote-1";
  const LEGACY = "linkshu.pendingAutoswapClaim.";
  const srcPs = [P(64, "a"), P(32, "b"), P(4, "c")];
  const minted = [P(64, "t1"), P(32, "t2")];
  const draft = (
    f: { amount?: number | undefined; maxFromSource?: number | undefined } = {},
  ) =>
    new M.AutoswapDraft({
      sourceMint: srcMint,
      targetMint: tgtMint,
      ...(f.amount !== undefined ? { amount: amt(f.amount) } : {}),
      ...(f.maxFromSource !== undefined
        ? { maxFromSource: amt(f.maxFromSource) }
        : {}),
    });
  const paid: Effect.Effect<M.MeltReceipt, M.MeltError> = Effect.succeed(
    new M.MeltReceipt({
      mint: srcMint,
      quoteId: qId("mq-1"),
      paidAmount: amt(96),
      feeReserve: nn(4),
      feePaid: nn(2),
      changeAmount: nn(0),
    }),
  );
  const short = (req: number): Effect.Effect<M.MeltReceipt, M.MeltError> =>
    Effect.fail(Core.shortFunds(srcMint, req, 100));
  const setup = async (
    a: {
      states?: ReadonlyArray<QS>;
      check?: (q: string) => Promise<C.MintQuoteBolt11Response>;
      mintProofs?: (c: number) => Promise<C.Proof[]>;
      restore?: C.Proof[];
      feePpk?: number;
      melts?: ReadonlyArray<Effect.Effect<M.MeltReceipt, M.MeltError>>;
      storage?: H.Storage;
      seed?: boolean;
    } = {},
  ) => {
    const [quoted, restores, drafts]: [
      number[],
      Array<{ start: number; count: number }>,
      M.MeltDraft[],
    ] = [[], [], []];
    let [checks, curAmt] = [0, 50];
    const states: ReadonlyArray<QS> = a.states ?? ["PAID"];
    const melts = a.melts ?? [paid];
    const meltSvc = M.Melt.of({
      status: () => Effect.succeed("UNPAID"),
      cost: () => Effect.die("unused"),
      resumePending: Effect.succeed([]),
      meltEnvelope: () => Effect.die("unused"),
      quote: (d) =>
        Effect.succeed(
          new M.MeltQuote({
            quoteId: qId("mq-1"),
            mint: d.mint,
            amount: amt(curAmt),
            feeReserve: nn(4),
            expiresAt: null,
          }),
        ),
      melt: (d) => (
        drafts.push(d),
        melts[Math.min(drafts.length - 1, melts.length - 1)] ??
          Effect.die("none")
      ),
    });
    const mq = (quote: string, state: QS = "UNPAID") =>
      H.mintQuoteRes({
        quote,
        request: inv,
        amount: C.Amount.from(96),
        state,
        expiry: null,
      });
    const wallet = H.fakeWallet({
      keyChain: H.fakeKeyChain(
        a.feePpk !== undefined
          ? [new C.Keyset(H.KEYSET_HEX, "sat", true, a.feePpk)]
          : [],
      ),
      checkProofsStates: H.answerProofStates(),
      createMintQuoteBolt11: async (v) => (
        (curAmt = typeof v === "number" ? v : -1),
        quoted.push(curAmt),
        mq(`target-quote-${quoted.length}`)
      ),
      checkMintQuoteBolt11: (q) =>
        a.check
          ? a.check(q)
          : Promise.resolve(
              mq(q, states[Math.min(checks++, states.length - 1)] ?? "PAID"),
            ),
      mintProofsBolt11: (_a, _q, _c, out) =>
        a.mintProofs ? a.mintProofs(detC(out)) : Promise.resolve(minted),
      restore: async (start, count) => {
        restores.push({ start, count });
        if (!a.restore) throw new Error("no restore");
        return { proofs: a.restore, lastCounterWithSignature: 2 };
      },
    });
    const r = H.makeSvcRunner(
      M.Autoswap,
      M.Autoswap.layerWithoutDependencies.pipe(
        Layer.provideMerge(Layer.succeed(M.Melt, meltSvc)),
      ),
      { wallet, storage: a.storage },
    );
    if (a.seed) await r.seed(srcMint, srcPs);
    return {
      ...r,
      quoted,
      restores,
      drafts,
      claim: (f?: Parameters<typeof draft>[0]) =>
        r.call((s) => s.claim(draft(f))),
      claimErr: (f?: Parameters<typeof draft>[0]) =>
        r.callErr((s) => s.claim(draft(f))),
      resume: () => r.call((s) => s.resumePendingClaims),
      asOps: () =>
        r.ops().then((os) => os.filter((o) => o.kind === "autoswap")),
    };
  };
  const writePending = (s: H.Storage, counter: number | null, at = now()) =>
    runP(
      autoswapRecords({
        kv: s.kv,
        operationStore: s.operations,
        inspector: H.recordingInspector().service,
      }).create({
        quoteId: qId(qid),
        mint: tgtMint,
        unit: H.SAT,
        keysetId: ksId(H.KEYSET_HEX),
        amount: amt(96),
        invoice: mkInv(inv),
        sourceMint: srcMint,
        expiresAt: null,
        createdAt: unix(at),
        counter,
      }),
    );

  it("plans moves, steps down on shortfall, enforces caps, and resumes/retires/dedupes claims", async () => {
    const [main, small, large] = ["main", "small", "large"].map((n) =>
      mUrl(`https://${n}.example`),
    );
    const plan = M.planMintMove({
      toMint: main,
      balances: [
        { mint: main, amount: 40 },
        { mint: small, amount: 20 },
        { mint: large, amount: 80 },
      ],
    });
    expect(plan).toEqual({
      fromMint: large,
      toMint: main,
      sourceBalance: 80,
      targetBalance: 40,
      maxBalanceAfterMove: 120,
    });
    expect([
      M.mintMoveCovers({ plan, amount: 100, spendable: 80 }),
      M.mintMoveCovers({ plan, amount: 70, spendable: 80 }),
      M.mintMoveCovers({ plan, amount: 121, spendable: 80 }),
      M.mintMoveCovers({ plan: null, amount: 100, spendable: 80 }),
    ]).toEqual([true, false, false, false]);

    const h1 = await setup({ seed: true });
    expect(await h1.claim()).toMatchObject({ movedAmount: 96, feePaid: 2 });
    expect(h1.quoted).toEqual([100]);
    expect((await h1.asOps())[0]).toMatchObject({ status: "done", counter: 1 });
    const h2 = await setup({ seed: true, melts: [short(105), paid] });
    await h2.claim();
    expect(h2.quoted).toEqual([100, 95]);
    const h3 = await setup({ seed: true, melts: [short(105)] });
    expect(await h3.claimErr({ amount: 100 })).toMatchObject({
      _tag: "InsufficientFunds",
      required: 105,
    });
    const h4 = await setup({ seed: true, feePpk: 300 });
    expect(await h4.claimErr({ maxFromSource: 54, amount: 50 })).toMatchObject({
      _tag: "InsufficientFunds",
      required: 54,
      available: 54,
    });
    expect(h4.drafts).toEqual([]);
    const over = Effect.fail(
      new D.MaxTotalExceeded({
        mint: srcMint,
        total: amt(55),
        maxTotal: amt(54),
      }),
    );
    const h5 = await setup({ seed: true, states: ["UNPAID"], melts: [over] });
    expect((await h5.claimErr({ maxFromSource: 54, amount: 50 }))._tag).toBe(
      "MaxTotalExceeded",
    );
    expect((await h5.asOps())[0]?.status).toBe("failed");
    const h6 = await setup({ seed: true });
    await h6.claim({ maxFromSource: 54, amount: 50 });
    expect(h6.drafts).toMatchObject([{ quoteId: "mq-1", maxTotal: 54 }]);

    const s1 = H.freshStorage();
    await (
      await setup({ seed: true, mintProofs: H.failNet, storage: s1 })
    ).claimErr();
    const hr1 = await setup({
      states: ["ISSUED"],
      restore: minted,
      storage: s1,
    });
    expect(await hr1.resume()).toMatchObject([
      { status: "claimed", amount: 96 },
    ]);
    expect(hr1.restores).toEqual([{ start: 1, count: 64 }]);
    expect(await hr1.resume()).toEqual([]);

    const dayOld = now() - 25 * 3600;
    const rej = {
      states: ["PAID"] as const,
      mintProofs: () => H.failMint(20002, "already issued"),
    };
    for (const [c, at, wArgs, want] of [
      [1, dayOld, { check: H.failNet }, "not-claimable-yet"],
      [null, dayOld, { states: ["UNPAID"] as const }, "dropped"],
      [1, now(), rej, "not-claimable-yet"],
      [1, dayOld, rej, "dropped"],
    ] as const) {
      const storage = H.freshStorage();
      await writePending(storage, c, at);
      expect(
        (await (await setup({ ...wArgs, storage })).resume())[0]?.status,
      ).toBe(want);
    }
    const sLeg = H.freshStorage();
    await H.putLegacy(sLeg, LEGACY, tgtMint, qid, {
      quoteId: qid,
      mint: tgtMint,
      unit: "sat",
      keysetId: H.KEYSET_HEX,
      amount: 96,
      invoice: inv,
      sourceMint: srcMint,
      createdAt: now(),
      mintCounter: 1,
    });
    const hLeg = await setup({
      states: ["ISSUED"],
      restore: minted,
      storage: sLeg,
    });
    expect(await hLeg.resume()).toMatchObject([
      { status: "claimed", amount: 96 },
    ]);
    expect(await runP(sLeg.kv.listKeys(LEGACY))).toEqual([]);

    const sConc = H.freshStorage();
    await writePending(sConc, null, dayOld - 86_400);
    const calls: number[] = [];
    const hConc = await setup({
      storage: sConc,
      check: async () =>
        H.mintQuoteRes({
          quote: qid,
          request: inv,
          amount: C.Amount.from(96),
          state: calls.length === 0 ? "PAID" : "ISSUED",
          expiry: null,
        }),
      mintProofs: (c) => (calls.push(c), Promise.resolve(minted)),
    });
    const res = Effect.flatMap(M.Autoswap, (a) => a.resumePendingClaims);
    const all = await hConc.run(
      Effect.all([res, res, res], { concurrency: "unbounded" }),
    );
    expect([all.flat().map((r) => r.status), calls.length]).toEqual([
      ["claimed"],
      1,
    ]);
  });

  it("matches exact fee estimates across single, mixed-fee, and full-sweep balances", async () => {
    const OLD = "00ffee0011223344";
    const split = (a: number): number[] =>
      a === 0
        ? []
        : C.splitAmount(a, H.feeKeyset(0).keys).map((p) => p.toNumber());
    const sum = (ps: ReadonlyArray<C.ProofLike>) =>
      ps.reduce((t, e) => t + C.Amount.from(e.amount).toNumber(), 0);
    const old = (amount: number) => ({ amount, keyset: OLD });
    const setUp = async (
      amounts: ReadonlyArray<number | { amount: number; keyset: string }>,
      { ppk = 200, oldPpk = 0 } = {},
    ) => {
      const feeOf = (ins: ReadonlyArray<{ id: string }>) =>
        Math.ceil(
          ins.reduce((s, i) => s + (i.id === OLD ? oldPpk : ppk), 0) / 1000,
        );
      const keysets = [
        H.feeKeyset(ppk),
        new C.Keyset(OLD, "sat", false, oldPpk),
      ];
      const chain = C.KeyChain.fromCache(
        srcMint,
        "sat",
        C.KeyChain.mintToCacheDTO(
          srcMint,
          keysets.map((k) => ({
            id: k.id,
            unit: "sat",
            active: k.isActive,
            input_fee_ppk: k.fee,
          })),
          [],
        ),
      );
      let seq = 0;
      const fresh = (as: ReadonlyArray<number>) =>
        as.map((a) => P(a, `f-${++seq}`));
      const qs: Array<{
        id: number;
        amount: number;
        state: QS;
        melt?: C.MeltQuoteBolt11Response;
      }> = [];
      const reqs: string[] = [];
      const fees = {
        reserveOf: (a: number) => Math.max(2, Math.ceil(a / 100)),
      };
      const byQ = (k: string) => {
        const e = qs[Number(k.split("-")[1]) - 1];
        assert(e !== undefined);
        return e;
      };
      const mqRes = (e: (typeof qs)[number]) =>
        H.mintQuoteRes({
          quote: `mint-${e.id}`,
          request: `lnbc-${e.id}`,
          amount: C.Amount.from(e.amount),
          state: e.state,
          expiry: null,
        });
      const source = H.fakeWallet({
        keyChain: H.fakeKeyChain(keysets),
        checkProofsStates: H.answerProofStates(),
        selectProofsToSend: (ps, a, inc) =>
          C.selectProofsRGLI(ps, a, chain, inc),
        send: async (amount, ps, cfg) => {
          const n = C.Amount.from(amount).toNumber();
          const send = cfg?.includeFees
            ? [...split(n), ...split(Core.feeInclusiveTotal(source, n) - n)]
            : split(n);
          const total = send.reduce((o, v) => o + v, 0);
          const { send: ins, keep: unsel } = C.selectProofsRGLI(
            ps,
            total,
            chain,
            true,
          );
          const chg = sum(ins) - total - feeOf(ins);
          if (ins.length === 0 || chg < 0) throw new Error("Not enough funds");
          reqs.push("source swap");
          return {
            send: fresh(send),
            keep: [
              ...fresh(split(chg)),
              ...unsel.map((e) =>
                P(C.Amount.from(e.amount).toNumber(), e.secret),
              ),
            ],
          };
        },
        createMeltQuoteBolt11: async (i) => {
          reqs.push("source melt quote");
          const e = byQ(i);
          return (e.melt = H.meltQuoteRes({
            quote: `melt-${e.id}`,
            amount: C.Amount.from(e.amount),
            expiry: now() + 600,
            request: i,
            fee_reserve: C.Amount.from(fees.reserveOf(e.amount)),
          }));
        },
        checkMeltQuoteBolt11: async (q) => {
          const st = byQ(typeof q === "string" ? q : q.quote).melt;
          assert(st !== undefined);
          return st;
        },
        meltProofsBolt11: async (q, ins) => {
          reqs.push("source melt");
          const owed =
            q.amount.toNumber() + q.fee_reserve.toNumber() + feeOf(ins);
          if (sum(ins) < owed) return H.failMint(11000, "below fees");
          const e = byQ(q.request);
          e.state = "PAID";
          e.melt = { ...q, state: "PAID", payment_preimage: "00" };
          return {
            quote: e.melt,
            change: fresh(split(sum(ins) - owed)),
            outputData: [],
          };
        },
      });
      const target = H.fakeWallet({
        keyChain: H.fakeKeyChain([H.feeKeyset(ppk)]),
        checkProofsStates: H.answerProofStates(),
        createMintQuoteBolt11: async (amount) => {
          reqs.push("target mint quote");
          const e = {
            id: qs.length + 1,
            amount: C.Amount.from(amount).toNumber(),
            state: "UNPAID" as const,
          };
          qs.push(e);
          return mqRes(e);
        },
        checkMintQuoteBolt11: async (q) => mqRes(byQ(q)),
        mintProofsBolt11: async (amount, q) => {
          reqs.push("target mint");
          const e = byQ(q);
          assert(e.state === "PAID");
          e.state = "ISSUED";
          return fresh(split(C.Amount.from(amount).toNumber()));
        },
      });
      const r = H.makeSvcRunner(
        M.Autoswap,
        M.Autoswap.layerWithoutDependencies.pipe(
          Layer.provideMerge(M.Melt.layerWithoutDependencies),
        ),
        { wallets: { [srcMint]: source, [tgtMint]: target } },
      );
      await r.seed(
        srcMint,
        amounts.map((e, i) =>
          typeof e === "number"
            ? P(e, `s-${i}`)
            : P(e.amount, `s-${i}`, e.keyset),
        ),
      );
      const bal = async (m: D.MintUrl) =>
        H.amountIn(
          (await r.proofs()).filter((e) => e.mint === m),
          "available",
        );
      return {
        fees,
        reqs,
        bal,
        est: (amount?: number) =>
          r.call((s) => s.estimate(draft({ amount }), { exact: true })),
        estRes: (amount?: number) =>
          r.callRes((s) => s.estimate(draft({ amount }), { exact: true })),
        claim: (f?: Parameters<typeof draft>[0]) =>
          r.call((s) => s.claim(draft(f))),
        claimErr: (f?: Parameters<typeof draft>[0]) =>
          r.callErr((s) => s.claim(draft(f))),
      };
    };
    const estAndMove = async (
      s: Awaited<ReturnType<typeof setUp>>,
      amount?: number,
    ) => {
      const estimate = await s.est(amount);
      const before = await s.bal(srcMint);
      await s.claim({
        amount: estimate.amount,
        maxFromSource: estimate.totalFromSource,
      });
      return {
        estimate,
        debited: before - (await s.bal(srcMint)),
        arrived: await s.bal(tgtMint),
      };
    };
    const r1 = await estAndMove(await setUp([512]), 300);
    expect(r1.estimate).toMatchObject({
      amount: 300,
      lightningFeeReserve: 3,
      inputFee: 3,
      totalFromSource: 306,
    });
    expect([r1.debited, r1.arrived]).toEqual([306, 300]);
    const s2 = await setUp([64, old(1)], { ppk: 0, oldPpk: 10_000 });
    s2.fees.reserveOf = () => 2;
    const r2 = await estAndMove(s2, 56);
    expect([r2.debited, r2.arrived]).toEqual([58, 56]);
    const mix = [old(256), 128, old(64), 32, 16, old(8), 4, 2, old(1), 1];
    for (const a of [5, 37, 120, 333, 401]) {
      const r = await estAndMove(
        await setUp(mix, { ppk: 200, oldPpk: 1500 }),
        a,
      );
      expect(r.debited).toBeLessThanOrEqual(r.estimate.totalFromSource);
      expect(r.arrived).toBe(a);
    }
    for (const bal of [[64, 32, 4, 1], [512], [1000, 400, 81]])
      for (const ppk of [0, 200, 1000]) {
        const s = await setUp(bal, { ppk });
        s.fees.reserveOf = (a) => Math.max(2, Math.ceil(a / 50));
        const worth = bal
          .filter((a) => a > ppk / 1000)
          .reduce((t, a) => t + a, 0);
        const sweep = await s.est();
        const plus1 = await s.estRes(sweep.amount + 1);
        expect(sweep.totalFromSource).toBeLessThanOrEqual(worth);
        if (plus1._tag === "Success")
          expect(plus1.success.totalFromSource).toBeGreaterThan(worth);
        const moved = await estAndMove(s);
        expect(moved.debited).toBeLessThanOrEqual(sweep.totalFromSource);
        expect(moved.arrived).toBe(sweep.amount);
      }
    const sCap = await setUp([256, 128, 64, 64, 32, 16, 16, 8, 8, 4, 2, 1, 1]);
    await sCap.claim({ maxFromSource: 512 });
    expect(600 - (await sCap.bal(srcMint))).toBeLessThanOrEqual(512);
    const sAbort = await setUp([512]);
    const est = await sAbort.est(300);
    sAbort.fees.reserveOf = () => 10;
    sAbort.reqs.length = 0;
    const errAbort = await sAbort.claimErr({
      amount: 300,
      maxFromSource: est.totalFromSource,
    });
    expect(errAbort._tag).toBe("InsufficientFunds");
    expect(sAbort.reqs).toEqual(["target mint quote", "source melt quote"]);
    const sNoMax = await setUp(
      Array.from({ length: 20 }, () => old(2)),
      { ppk: 1000, oldPpk: 0 },
    );
    sNoMax.fees.reserveOf = () => 2;
    expect((await sNoMax.claim()).movedAmount).toBe(20);
  });
});

describe("Topup", () => {
  const inv = "lnbc160n1pexampleinvoice";
  const qid = "quote-1";
  const LEGACY = "linkshu.pendingTopup.";
  const minted = [P(8, "topup-a"), P(8, "topup-b")];
  const lockKey = M.QuoteLockingKey.make("ab".repeat(32));
  const lockPub =
    "0381aaadc8a5e83f4576df823cf22a5b1969cf704a0d5f6f68bd757410c9917aac";
  const draft = new M.TopupDraft({ mint, amount: amt(16) });
  const qRes = (state: QS, expiry: number | null = null, quote = qid) =>
    H.mintQuoteRes({
      quote,
      request: inv,
      amount: C.Amount.from(16),
      state,
      expiry,
    });
  const paidQ = (locked: boolean) =>
    new M.PaidQuoteDraft({
      quoteId: qId(qid),
      mint,
      amount: amt(16),
      invoice: mkInv(inv),
      expiresAt: null,
      locked,
    });
  const mk = (
    a: {
      state?: QS;
      expiry?: number | null;
      nut20?: boolean;
      check?: () => Promise<C.MintQuoteBolt11Response>;
      mintProofs?: (c: number, q: string) => Promise<C.Proof[]>;
      restore?: C.Proof[];
      stateOf?: ((s: string) => H.ProofStateName) | undefined;
      storage?: H.Storage;
    } = {},
  ) => {
    const [counters, configs, restores, lockedTo, mints, checked]: [
      number[],
      Array<C.MintProofsConfig | undefined>,
      Array<{ start: number; count: number }>,
      string[],
      string[],
      string[],
    ] = [[], [], [], [], [], []];
    let cur: QS = a.state ?? "PAID";
    const wallet = H.fakeWallet({
      checkProofsStates: H.answerProofStates(a.stateOf),
      ...(a.nut20
        ? {
            getMintInfo: () =>
              H.fakeMintInfo(true, { "20": { supported: true } }),
          }
        : {}),
      createMintQuoteBolt11: async () => qRes("UNPAID", a.expiry ?? null),
      createLockedMintQuote: async (_a, pk) => (
        lockedTo.push(pk),
        { ...qRes("UNPAID", a.expiry ?? null), pubkey: pk }
      ),
      checkMintQuoteBolt11: (q) => (
        checked.push(q),
        a.check ? a.check() : Promise.resolve(qRes(cur, a.expiry ?? null, q))
      ),
      mintProofsBolt11: (_a, q, cfg, out) => {
        const c = detC(out);
        counters.push(c);
        configs.push(cfg);
        mints.push(q);
        cur = "ISSUED";
        return a.mintProofs ? a.mintProofs(c, q) : Promise.resolve(minted);
      },
      restore: async (start, count) => {
        restores.push({ start, count });
        if (!a.restore) throw new Error("no restore");
        return { proofs: a.restore, lastCounterWithSignature: 2 };
      },
    });
    const storage = a.storage ?? H.freshStorage();
    const env = H.makeBaseEnv({ wallet, storage });
    const layer = M.Topup.layerWithoutDependencies.pipe(
      Layer.provideMerge(env.layer),
    );
    const run = <A, E>(p: Effect.Effect<A, E, M.Topup | Scope.Scope>) =>
      runP(p.pipe(Effect.scoped, Effect.provide(layer)));
    const runClock = <A, E>(p: Effect.Effect<A, E, M.Topup | Scope.Scope>) =>
      run(H.onClock(p, "1000 seconds"));
    const startEff = (o?: { lockingKey?: M.QuoteLockingKey }) =>
      Effect.flatMap(M.Topup, (t) =>
        Effect.flatMap(t.start(draft, o), (h) =>
          Effect.map(h.result, (receipt) => ({ quote: h.quote, receipt })),
        ),
      );
    const resumeEff = (o?: { lockingKey?: M.QuoteLockingKey }) =>
      Effect.gen(function* () {
        const hs = yield* (yield* M.Topup).resumePending(o);
        return {
          count: hs.length,
          receipt: hs[0] ? yield* hs[0].result : null,
        };
      });
    return {
      storage,
      events: env.events,
      counters,
      configs,
      restores,
      lockedTo,
      mints,
      checked,
      pay: () => void (cur = "PAID"),
      runClock,
      startEff,
      start: (o?: { lockingKey?: M.QuoteLockingKey }) => run(startEff(o)),
      startErr: (o?: { lockingKey?: M.QuoteLockingKey }) =>
        run(Effect.flip(startEff(o))),
      resume: (o?: { lockingKey?: M.QuoteLockingKey }) => run(resumeEff(o)),
      resumeErr: (o?: { lockingKey?: M.QuoteLockingKey }) =>
        run(Effect.flip(resumeEff(o))),
      adoptErr: (locked: boolean, o?: { lockingKey?: M.QuoteLockingKey }) =>
        run(
          Effect.flip(
            Effect.flatMap(M.Topup, (t) => t.adopt(paidQ(locked), o)),
          ),
        ),
      proofs: () => runP(storage.proofs.all),
      kvGet: (k: string) => runP(storage.kv.get(k)),
      onlyOp: async () =>
        H.onlyOp(await runP(storage.operations.loadAll), "topup"),
    };
  };
  const writePending = (
    s: H.Storage,
    r: {
      counter: number | null;
      expiresAt?: number | null;
      createdAt?: number;
      locked?: boolean;
    },
  ) =>
    runP(
      topupRecords({
        kv: s.kv,
        operationStore: s.operations,
        inspector: H.recordingInspector().service,
      }).create({
        quoteId: qId(qid),
        mint,
        unit: H.SAT,
        keysetId: ksId(H.KEYSET_HEX),
        amount: amt(16),
        invoice: mkInv(inv),
        expiresAt: r.expiresAt ? unix(r.expiresAt) : null,
        createdAt: unix(r.createdAt ?? now()),
        counter: r.counter,
        locked: r.locked ?? false,
      }),
    );
  const legacySet = (
    s: H.Storage,
    mintCounter: number | null,
    createdAt = now(),
  ) =>
    H.putLegacy(s, LEGACY, mint, qid, {
      quoteId: qid,
      mint,
      unit: "sat",
      keysetId: H.KEYSET_HEX,
      amount: 16,
      invoice: inv,
      expiresAt: null,
      createdAt,
      mintCounter,
    });

  it("mints, reclaims, locks NUT-20, adopts, carries legacy KV, and deduplicates watchers", async () => {
    const h = mk();
    expect((await h.start()).receipt).toMatchObject({
      amount: 16,
      quoteId: qid,
    });
    expect([
      (await h.proofs()).length,
      h.counters,
      await h.kvGet(cKey),
    ]).toEqual([2, [1], "65"]);
    expect(await h.onlyOp()).toMatchObject({ status: "done", counter: 1 });

    const s1 = H.freshStorage();
    expect(
      (await mk({ storage: s1, mintProofs: H.failNet }).startErr())._tag,
    ).toBe("MintUnreachable");
    const h1 = mk({ storage: s1, state: "ISSUED", restore: minted });
    expect((await h1.resume()).receipt?.amount).toBe(16);
    expect(h1.restores).toEqual([{ start: 1, count: 64 }]);
    expect(H.proofsIn(await h1.proofs(), "available")).toHaveLength(2);
    for (const [restore, stateOf, tag, status] of [
      [[], undefined, "QuoteAlreadyIssued", "failed"],
      [minted, () => "PENDING" as const, "MintRejected", "pending"],
    ] as const) {
      const s = H.freshStorage();
      await writePending(s, { counter: 1 });
      const hx = mk({
        storage: s,
        state: "ISSUED",
        restore: [...restore],
        stateOf,
      });
      expect([(await hx.resumeErr())._tag, (await hx.onlyOp()).status]).toEqual(
        [tag, status],
      );
    }
    const s4 = H.freshStorage();
    const h4a = mk({ storage: s4 });
    const done = await h4a.start();
    await runP(
      s4.operations.update((await h4a.onlyOp()).id, { status: "pending" }),
    );
    const h4b = mk({ storage: s4, state: "ISSUED", restore: minted });
    expect((await h4b.resume()).receipt?.operationId).toBe(
      done.receipt.operationId,
    );
    expect(await h4b.proofs()).toHaveLength(2);

    const expired = now() - 60;
    const he1 = mk({ state: "UNPAID", expiry: expired });
    expect([(await he1.startErr())._tag, (await he1.onlyOp()).status]).toEqual([
      "QuoteExpired",
      "failed",
    ]);
    const he2 = mk({ state: "UNPAID", expiry: 1010, check: H.failNet });
    const e2 = await he2.runClock(
      H.runOnTestClock(Effect.flip(he2.startEff()), "5 seconds"),
    );
    expect([e2._tag, (await he2.onlyOp()).status]).toEqual([
      "MintUnreachable",
      "pending",
    ]);
    const s3 = H.freshStorage();
    await writePending(s3, {
      counter: null,
      expiresAt: expired - 3540,
      createdAt: expired - 4140,
    });
    expect((await mk({ storage: s3 }).resume()).receipt?.amount).toBe(16);

    const h4 = mk({ nut20: true });
    expect((await h4.start({ lockingKey: lockKey })).quote.locked).toBe(true);
    expect([h4.lockedTo, h4.configs]).toEqual([
      [lockPub],
      [{ privkey: lockKey }],
    ]);
    H.noSecrets(h4.events, lockKey);
    expect((await mk({ state: "ISSUED" }).adoptErr(false))._tag).toBe(
      "QuoteAlreadyIssued",
    );
    const s6 = H.freshStorage();
    await mk({ storage: s6, mintProofs: H.failNet }).adoptErr(true, {
      lockingKey: lockKey,
    });
    expect((await mk({ storage: s6 }).resumeErr())._tag).toBe("MintRejected");
    const h6 = mk({ storage: s6 });
    expect((await h6.resume({ lockingKey: lockKey })).receipt?.amount).toBe(16);
    expect(h6.configs).toEqual([{ privkey: lockKey }]);

    const s7 = H.freshStorage();
    await legacySet(s7, 1);
    const r7 = await mk({
      storage: s7,
      state: "ISSUED",
      restore: minted,
    }).resume();
    expect([r7.receipt?.amount, await runP(s7.kv.listKeys(LEGACY))]).toEqual([
      16,
      [],
    ]);

    const finish = (hs: ReadonlyArray<M.TopupHandle>) =>
      H.runOnTestClock(
        Effect.forEach(hs, (x) => Effect.exit(x.result)),
        "5 seconds",
      );
    const sw1 = H.freshStorage();
    await writePending(sw1, { counter: null, createdAt: 1000 });
    const f1 = mk({ storage: sw1, state: "UNPAID" });
    const n1 = await f1.runClock(
      Effect.gen(function* () {
        const t = yield* M.Topup;
        const c = yield* Effect.all([t.resumePending(), t.resumePending()], {
          concurrency: "unbounded",
        });
        yield* H.settlePromises;
        yield* TestClock.adjust("5 seconds");
        const later = yield* t.resumePending();
        f1.pay();
        const hs = [...c, later].flat();
        yield* finish(hs);
        return hs.length;
      }),
    );
    expect([n1, f1.mints]).toEqual([1, [qid]]);

    const sw2 = H.freshStorage();
    const done2 = await writePending(sw2, { counter: 1, createdAt: 1000 });
    await runP(sw2.operations.update(done2.id, { status: "done" }));
    await legacySet(sw2, null, 1000);
    const f2 = mk({ storage: sw2, state: "UNPAID" });
    const n2 = await f2.runClock(
      Effect.map(
        Effect.flatMap(M.Topup, (t) => t.resumePending()),
        (x) => x.length,
      ),
    );
    expect([n2, f2.checked]).toEqual([0, []]);

    const sw3 = H.freshStorage();
    await writePending(sw3, { counter: null, createdAt: 1000 });
    const f3 = mk({ storage: sw3, state: "UNPAID" });
    const r3 = await f3.runClock(
      Effect.gen(function* () {
        const t = yield* M.Topup;
        const w = yield* t.resumePending();
        yield* H.settlePromises;
        const before = f3.checked.length;
        f3.pay();
        const adopted = yield* Effect.flip(t.adopt(paidQ(false)));
        const delta = f3.checked.length - before;
        yield* finish(w);
        return { adopted, delta };
      }),
    );
    expect([r3.adopted._tag, r3.delta, f3.mints]).toEqual([
      "QuoteInProgress",
      0,
      [qid],
    ]);
  });
});
