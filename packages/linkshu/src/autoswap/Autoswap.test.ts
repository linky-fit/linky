import * as C from "@cashu/cashu-ts";
import { Effect, Layer } from "effect";
import * as D from "../domain";
import { autoswapRecords } from "../internal/quotes";
import * as M from "../melt/Melt";
import * as H from "../testing/harness";
import * as A from "./Autoswap";

const srcMint = D.MintUrl.make("https://source.example");
const tgtMint = D.MintUrl.make("https://target.example");
const sat = D.CurrencyUnit.make("sat");
const inv = "lnbc1pexampleinvoice";
const qid = "target-quote-1";
const LEGACY = "linkshu.pendingAutoswapClaim.";
const srcPs = [H.proof(64, "a"), H.proof(32, "b"), H.proof(4, "c")];
const minted = [H.proof(64, "t1"), H.proof(32, "t2")];
const now = () => Math.floor(Date.now() / 1000);
const draft = (
  f: { amount?: number | undefined; maxFromSource?: number | undefined } = {},
) =>
  new A.AutoswapDraft({
    sourceMint: srcMint,
    targetMint: tgtMint,
    ...(f.amount !== undefined ? { amount: D.Amount.make(f.amount) } : {}),
    ...(f.maxFromSource !== undefined
      ? { maxFromSource: D.Amount.make(f.maxFromSource) }
      : {}),
  });
const paid: Effect.Effect<M.MeltReceipt, M.MeltError> = Effect.succeed(
  new M.MeltReceipt({
    mint: srcMint,
    quoteId: D.QuoteId.make("mq-1"),
    paidAmount: D.Amount.make(96),
    feeReserve: D.NonNegativeAmount.make(4),
    feePaid: D.NonNegativeAmount.make(2),
    changeAmount: D.NonNegativeAmount.make(0),
  }),
);
const short = (req: number): Effect.Effect<M.MeltReceipt, M.MeltError> =>
  Effect.fail(
    new D.InsufficientFunds({
      mint: srcMint,
      required: D.Amount.make(req),
      available: D.NonNegativeAmount.make(100),
    }),
  );
const setup = async (
  a: {
    states?: ReadonlyArray<"UNPAID" | "PAID" | "ISSUED">;
    check?: (q: string) => Promise<C.MintQuoteBolt11Response>;
    mintProofs?: (c: number) => Promise<C.Proof[]>;
    restore?: C.Proof[];
    feePpk?: number;
    melts?: ReadonlyArray<Effect.Effect<M.MeltReceipt, M.MeltError>>;
    storage?: H.Storage;
    seed?: boolean;
  } = {},
) => {
  const quoted: number[] = [];
  const restores: Array<{ start: number; count: number }> = [];
  const drafts: M.MeltDraft[] = [];
  let [checks, amt] = [0, 50];
  const states = a.states ?? ["PAID"];
  const melts = a.melts ?? [paid];
  const meltSvc = M.Melt.of({
    status: () => Effect.succeed("UNPAID"),
    cost: () => Effect.die("unused"),
    resumePending: Effect.succeed([]),
    meltEnvelope: () => Effect.die("unused"),
    quote: (d) =>
      Effect.succeed(
        new M.MeltQuote({
          quoteId: D.QuoteId.make("mq-1"),
          mint: d.mint,
          amount: D.Amount.make(amt),
          feeReserve: D.NonNegativeAmount.make(4),
          expiresAt: null,
        }),
      ),
    melt: (d) => (
      drafts.push(d),
      melts[Math.min(drafts.length - 1, melts.length - 1)] ?? Effect.die("none")
    ),
  });
  const mq = (quote: string, state: "UNPAID" | "PAID" | "ISSUED" = "UNPAID") =>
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
    createMintQuoteBolt11: async (v) => {
      amt = typeof v === "number" ? v : -1;
      quoted.push(amt);
      return mq(`target-quote-${quoted.length}`);
    },
    checkMintQuoteBolt11: (q) =>
      a.check
        ? a.check(q)
        : Promise.resolve(
            mq(q, states[Math.min(checks++, states.length - 1)] ?? "PAID"),
          ),
    mintProofsBolt11: (_a, _q, _c, out) =>
      a.mintProofs
        ? a.mintProofs(out?.type === "deterministic" ? out.counter : -1)
        : Promise.resolve(minted),
    restore: (start, count) => {
      restores.push({ start, count });
      return a.restore
        ? Promise.resolve({ proofs: a.restore, lastCounterWithSignature: 2 })
        : Promise.reject(new Error("no restore"));
    },
  });
  const layer = A.Autoswap.layerWithoutDependencies.pipe(
    Layer.provideMerge(Layer.succeed(M.Melt, meltSvc)),
  );
  const r = H.makeSvcRunner(A.Autoswap, layer, { wallet, storage: a.storage });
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
    asOps: () => r.ops().then((os) => os.filter((o) => o.kind === "autoswap")),
  };
};
const writePending = (
  s: H.Storage,
  counter: number | null,
  createdAt = now(),
) =>
  Effect.runPromise(
    autoswapRecords({
      kv: s.kv,
      operationStore: s.operations,
      inspector: H.recordingInspector().service,
    }).create({
      quoteId: D.QuoteId.make(qid),
      mint: tgtMint,
      unit: sat,
      keysetId: D.KeysetId.make(H.KEYSET_HEX),
      amount: D.Amount.make(96),
      invoice: D.Bolt11Invoice.make(inv),
      sourceMint: srcMint,
      expiresAt: null,
      createdAt: D.UnixSeconds.make(createdAt),
      counter,
    }),
  );

describe("Autoswap", () => {
  it("planMintMove & mintMoveCovers pick the largest other mint", () => {
    const [main, small, large] = [
      "https://main.example",
      "https://small.example",
      "https://large.example",
    ].map((u) => D.MintUrl.make(u));
    const plan = A.planMintMove({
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
    const cov = (p: typeof plan, amount: number) =>
      A.mintMoveCovers({ plan: p, amount, spendable: 80 });
    expect(cov(plan, 100)).toBe(true);
    expect(cov(plan, 70)).toBe(false);
    expect(cov(plan, 121)).toBe(false);
    expect(cov(null, 100)).toBe(false);
  });
  it("melts, steps down on shortfall, enforces explicit amount & maxFromSource", async () => {
    const h1 = await setup({ seed: true });
    expect(await h1.claim()).toMatchObject({ movedAmount: 96, feePaid: 2 });
    expect(h1.quoted).toEqual([100]);
    expect(await h1.asOps()).toMatchObject([{ status: "done", counter: 1 }]);
    const h2 = await setup({ seed: true, melts: [short(105), paid] });
    await h2.claim();
    expect(h2.quoted).toEqual([100, 95]);
    const h3 = await setup({ seed: true, melts: [short(105)] });
    expect(await h3.claimErr({ amount: 100 })).toMatchObject({
      _tag: "InsufficientFunds",
      required: 105,
    });
    const h4 = await setup({ seed: true, feePpk: 300 });
    const e4 = await h4.claimErr({ maxFromSource: 54, amount: 50 });
    expect(e4).toMatchObject({
      _tag: "InsufficientFunds",
      required: 54,
      available: 54,
    });
    expect(h4.drafts).toEqual([]);
    const over = Effect.fail(
      new D.MaxTotalExceeded({
        mint: srcMint,
        total: D.Amount.make(55),
        maxTotal: D.Amount.make(54),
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
  });
  it("resumes interrupted claims, retires expired/rejected claims, carries legacy KV, and dedupes concurrent resumes", async () => {
    const s1 = H.freshStorage();
    await (
      await setup({ seed: true, mintProofs: H.failNet, storage: s1 })
    ).claimErr();
    const h1 = await setup({
      states: ["ISSUED"],
      restore: minted,
      storage: s1,
    });
    expect(await h1.resume()).toMatchObject([
      { status: "claimed", amount: 96 },
    ]);
    expect(h1.restores).toEqual([{ start: 1, count: 64 }]);
    expect(await h1.resume()).toEqual([]);
    const dayOld = now() - 25 * 3600;
    const rej = {
      states: ["PAID"] as const,
      mintProofs: () => H.failMint(20002, "already issued"),
    };
    for (const [counter, at, wArgs, want] of [
      [1, dayOld, { check: H.failNet }, "not-claimable-yet"],
      [null, dayOld, { states: ["UNPAID"] as const }, "dropped"],
      [1, now(), rej, "not-claimable-yet"],
      [1, dayOld, rej, "dropped"],
    ] as const) {
      const storage = H.freshStorage();
      await writePending(storage, counter, at);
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
    expect(await Effect.runPromise(sLeg.kv.listKeys(LEGACY))).toEqual([]);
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
    const res = Effect.flatMap(A.Autoswap, (a) => a.resumePendingClaims);
    const all = await hConc.run(
      Effect.all([res, res, res], { concurrency: "unbounded" }),
    );
    expect(all.flat().map((r) => r.status)).toEqual(["claimed"]);
    expect(calls).toHaveLength(1);
  });
  it("matches exact fee estimates across single, mixed-fee, and full-sweep balances, and enforces maxFromSource", async () => {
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
      sched: { ppk: number; oldPpk?: number } = { ppk: 200 },
    ) => {
      const oldPpk = sched.oldPpk ?? 0;
      const feeOf = (ins: ReadonlyArray<{ id: string }>) =>
        Math.ceil(
          ins.reduce((s, i) => s + (i.id === OLD ? oldPpk : sched.ppk), 0) /
            1000,
        );
      const keysets = [
        H.feeKeyset(sched.ppk),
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
        as.map((a) => H.proof(a, `f-${++seq}`));
      const qs: Array<{
        id: number;
        amount: number;
        state: "UNPAID" | "PAID" | "ISSUED";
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
      const feeInc = (a: number) => {
        const base = split(a);
        const outF = (n: number) => Math.ceil((n * sched.ppk) / 1000);
        let f = outF(base.length);
        while (outF(base.length + split(f).length) > f) f += 1;
        return [...base, ...split(f)];
      };
      const source = H.fakeWallet({
        keyChain: H.fakeKeyChain(keysets),
        checkProofsStates: H.answerProofStates(),
        selectProofsToSend: (ps, a, inc) =>
          C.selectProofsRGLI(ps, a, chain, inc),
        send: async (amount, ps, cfg) => {
          const n = C.Amount.from(amount).toNumber();
          const send = cfg?.includeFees ? feeInc(n) : split(n);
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
                H.proof(C.Amount.from(e.amount).toNumber(), e.secret),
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
        keyChain: H.fakeKeyChain([H.feeKeyset(sched.ppk)]),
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
      const layer = A.Autoswap.layerWithoutDependencies.pipe(
        Layer.provideMerge(M.Melt.layerWithoutDependencies),
      );
      const r = H.makeSvcRunner(A.Autoswap, layer, {
        wallets: { [srcMint]: source, [tgtMint]: target },
      });
      await r.seed(
        srcMint,
        amounts.map((e, i) =>
          typeof e === "number"
            ? H.proof(e, `s-${i}`)
            : H.proof(e.amount, `s-${i}`, e.keyset),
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
    expect(r1.debited).toBe(306);
    expect(r1.arrived).toBe(300);
    const s2 = await setUp([64, old(1)], { ppk: 0, oldPpk: 10_000 });
    s2.fees.reserveOf = () => 2;
    const r2 = await estAndMove(s2, 56);
    expect(r2.debited).toBe(58);
    expect(r2.arrived).toBe(56);
    const mix = [old(256), 128, old(64), 32, 16, old(8), 4, 2, old(1), 1];
    for (const amt of [5, 37, 120, 333, 401]) {
      const r = await estAndMove(
        await setUp(mix, { ppk: 200, oldPpk: 1500 }),
        amt,
      );
      expect(r.debited).toBeLessThanOrEqual(r.estimate.totalFromSource);
      expect(r.arrived).toBe(amt);
    }
    for (const bal of [[64, 32, 4, 1], [512], [1000, 400, 81]]) {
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
    }
    const sCap = await setUp([256, 128, 64, 64, 32, 16, 16, 8, 8, 4, 2, 1, 1]);
    await sCap.claim({ maxFromSource: 512 });
    expect(600 - (await sCap.bal(srcMint))).toBeLessThanOrEqual(512);
    const sAbort = await setUp([512]);
    const est = await sAbort.est(300);
    sAbort.fees.reserveOf = () => 10;
    sAbort.reqs.length = 0;
    const eAbort = await sAbort.claimErr({
      amount: 300,
      maxFromSource: est.totalFromSource,
    });
    expect(eAbort._tag).toBe("InsufficientFunds");
    expect(sAbort.reqs).toEqual(["target mint quote", "source melt quote"]);
    const sNoMax = await setUp(
      Array.from({ length: 20 }, () => old(2)),
      { ppk: 1000, oldPpk: 0 },
    );
    sNoMax.fees.reserveOf = () => 2;
    expect((await sNoMax.claim()).movedAmount).toBe(20);
  });
});
