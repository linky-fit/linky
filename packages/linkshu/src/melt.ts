import {
  getPubKeyFromPrivKey,
  type MeltQuoteBolt11Response,
  type MintProofsConfig,
  type SendResponse,
} from "@cashu/cashu-ts";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import {
  Context,
  Duration,
  Effect,
  Fiber,
  Layer,
  Result,
  Schema as S,
  Struct,
  type Scope,
} from "effect";
import type { Proof } from "./codec";
import * as D from "./domain";
import * as Core from "./internal/core";
import * as Flows from "./internal/flows";

const { gen, fail, succeed, flatMap, map, result, andThen } = Effect;
const { amt, nonNeg, sat, mintRejected, mintCall, tryRaw, shortFunds } = Core;

// --- Melt ---
export class MeltDraft extends S.Class<MeltDraft>("MeltDraft")({
  mint: D.MintUrl,
  invoice: D.Bolt11Invoice,
  quoteId: S.optional(D.QuoteId),
  amount: S.optional(D.Amount),
  maxTotal: S.optional(D.Amount),
}) {}
export class MeltQuote extends S.Class<MeltQuote>("MeltQuote")({
  quoteId: D.QuoteId,
  mint: D.MintUrl,
  amount: D.Amount,
  feeReserve: D.NonNegativeAmount,
  expiresAt: S.NullOr(D.UnixSeconds),
}) {}
const zeroNn = () => succeed(nonNeg(0));
export class MeltReceipt extends S.Class<MeltReceipt>("MeltReceipt")({
  mint: D.MintUrl,
  quoteId: D.QuoteId,
  paidAmount: D.Amount,
  feeReserve: D.NonNegativeAmount,
  feePaid: D.NonNegativeAmount,
  changeAmount: D.NonNegativeAmount,
  swapFee: D.NonNegativeAmount.pipe(
    S.withDecodingDefaultType(zeroNn()),
    S.withConstructorDefault(zeroNn()),
  ),
}) {}
export class MeltCost extends S.Class<MeltCost>("MeltCost")({
  quote: MeltQuote,
  inputFee: D.NonNegativeAmount,
  maxTotal: D.Amount,
}) {}
export class MeltResumeResult extends S.Class<MeltResumeResult>(
  "MeltResumeResult",
)({
  quoteId: D.QuoteId,
  mint: D.MintUrl,
  operationId: D.OperationId,
  amount: D.Amount,
  status: S.Literals(["paid", "unpaid", "pending", "unresolved"]),
  receipt: S.NullOr(MeltReceipt),
}) {}
export const MeltError = S.Union([
  D.InsufficientFunds,
  D.MaxTotalExceeded,
  D.MintUnreachable,
  D.MintRejected,
  D.PaymentFailed,
  D.PaymentPending,
  D.QuoteExpired,
  D.CounterLockTimeout,
]);
export type MeltError = typeof MeltError.Type;
export class EnvelopeMeltDraft extends S.Class<EnvelopeMeltDraft>(
  "EnvelopeMeltDraft",
)({
  mint: D.MintUrl,
  key: D.EnvelopeKey,
  invoice: D.Bolt11Invoice,
  quoteId: S.optional(D.QuoteId),
}) {}
export const EnvelopeMeltError = S.Union([
  MeltError,
  D.EnvelopeNotFound,
  D.EnvelopeBusy,
]);
export type EnvelopeMeltError = typeof EnvelopeMeltError.Type;

const MELT_POLL = Duration.millis(500);
const MELT_TIMEOUT = Duration.seconds(30);
// Mint reports UNPAID until the melt request arrives; guard synced records.
const UNPAID_GRACE = 120;
const decState = S.decodeUnknownOption(
  S.Literals(["UNPAID", "PENDING", "PAID"]),
);
type QState = "UNPAID" | "PENDING" | "PAID" | null;
type QRef = { readonly quoteId: D.QuoteId; readonly mint: D.MintUrl };
const encMeltErr = S.encodeSync(
  S.fromJsonString(S.Union([D.MintRejected, D.MintUnreachable])),
);
const payFail = (q: QRef, detail: string) =>
  new D.PaymentFailed({ mint: q.mint, quoteId: q.quoteId, detail });
const pendingOf = (p: Flows.PendingMelt) =>
  new D.PaymentPending({
    mint: p.mint,
    quoteId: p.quoteId,
    operationId: p.id,
    amount: p.amount,
  });
const toMeltQuote = (mint: D.MintUrl, raw: MeltQuoteBolt11Response) => {
  const qid = Core.decQuoteId(raw.quote);
  const a = Core.decAmt(Core.cashuAmountToNumber(raw.amount));
  const res = Core.decNonNeg(Core.cashuAmountToNumber(raw.fee_reserve));
  return qid._tag === "None" || a._tag === "None" || res._tag === "None"
    ? fail(mintRejected(mint, "mint returned a malformed melt quote"))
    : succeed(
        new MeltQuote({
          quoteId: qid.value,
          mint,
          amount: a.value,
          feeReserve: res.value,
          expiresAt: Core.optOrNull(Core.decExp(raw.expiry)),
        }),
      );
};
const stateOf = (raw: MeltQuoteBolt11Response): QState =>
  Core.optOrNull(
    decState(
      typeof raw.state === "string"
        ? raw.state.trim().toUpperCase()
        : raw.state,
    ),
  );
const lockKey = (q: QRef) =>
  "linkshu.meltLock." + [q.mint, q.quoteId].map(encodeURIComponent).join(".");
const checkMeltQ = (w: Core.LoadedWallet, q: QRef) =>
  mintCall(q.mint, () => w.checkMeltQuoteBolt11(q.quoteId));
const boundedMelt = (mint: D.MintUrl) =>
  Core.boundedMintCall(mint, MELT_TIMEOUT, "the mint did not answer in time");
const meltResOf = (
  p: Flows.PendingMelt,
  status: MeltResumeResult["status"],
  receipt: MeltReceipt | null = null,
) =>
  new MeltResumeResult({
    quoteId: p.quoteId,
    mint: p.mint,
    operationId: p.id,
    amount: p.amount,
    status,
    receipt,
  });
type Target = {
  readonly mint: D.MintUrl;
  readonly invoice: D.Bolt11Invoice;
  readonly quoteId?: D.QuoteId | undefined;
  readonly amount?: D.Amount | undefined;
};
type Funded = {
  readonly spendCtx: Flows.SpendContext;
  readonly spendable: ReadonlyArray<D.StoredProof>;
  readonly swapped: SendResponse;
  readonly inputs: ReadonlyArray<Proof>;
};
type EnvInputs = {
  readonly proofs: ReadonlyArray<Proof>;
  readonly held: ReadonlyArray<D.StoredProof>;
  readonly tokenText: D.TokenText;
};
const makeMelt = gen(function* () {
  const deps = yield* Core.walletDeps;
  const { kv, proofStore, operationStore, instances, inspector } = deps;
  const { ins, book, setState } = Core.makeTools(deps, "melt");
  const { bip39Seed } = yield* D.CashuSeed;
  const records = Flows.meltRecords(deps);
  const emit = (q: QRef, s: string) =>
    Flows.emitQuoteState(inspector, "melt", q, s);
  const heldOf = (p: Flows.PendingMelt) =>
    map(proofStore.findByOperation(p.id), (ps) =>
      ps.filter((x) => x.state === "held"),
    );
  const returnIns = (
    m: Flows.MeltOfEnvelope,
    ps: ReadonlyArray<D.StoredProof>,
    reason: string,
  ) =>
    flatMap(Flows.returnToEnvelope(deps, m, ps, reason), (r) =>
      setState(r, "available", reason, null),
    );
  const releaseIns = (
    p: Flows.PendingMelt,
    st: "unpaid" | "failed",
    reason: string,
    err?: string,
  ) =>
    andThen(
      flatMap(heldOf(p), (ps) => returnIns(p, ps, reason)),
      records.settle(p, st, err),
    );
  const createQuoteAt = (w: Core.LoadedWallet, t: Target) =>
    gen(function* () {
      const raw = yield* mintCall(t.mint, () =>
        t.amount === undefined
          ? w.createMeltQuoteBolt11(t.invoice)
          : w.createMeltQuoteBolt11(t.invoice, t.amount * 1000),
      );
      const quote = yield* toMeltQuote(t.mint, raw);
      if (t.amount !== undefined && quote.amount !== t.amount)
        return yield* mintRejected(
          t.mint,
          "melt quote does not match the requested amount",
        );
      emit(quote, raw.state);
      return { raw, quote };
    });
  const reclaimChange = (w: Core.LoadedWallet, p: Flows.PendingMelt) =>
    gen(function* () {
      const blanks = Core.blankOutputCount(p.inputsTotal - p.amount);
      if (p.counter === null || blanks === 0) return [];
      const { proofs } = yield* Core.restoreRange(
        w,
        p.mint,
        p.counter,
        blanks,
        p.keysetId,
        "mint returned malformed proofs from the change reclaim",
      );
      return yield* Core.unspentFromRestore(proofStore, w, p.mint, proofs);
    });
  const finishPaid = (p: Flows.PendingMelt, chg: ReadonlyArray<Proof>) =>
    gen(function* () {
      const chgAmt = Core.totalAmount(chg);
      const feePaid = p.inputsTotal - p.amount - chgAmt;
      if (feePaid < 0)
        return yield* mintRejected(
          p.mint,
          "mint returned more change than the melt inputs held",
        );
      const held = yield* heldOf(p);
      const fresh = Core.domainToNewProofs(
        yield* Core.filterUnknown(proofStore, chg),
        p.mint,
        p.unit,
        "available",
        null,
      );
      yield* book(
        [{ proofs: fresh, reason: "melt-change" }],
        [{ proofs: held, state: "spent", reason: "melt-paid" }],
      );
      const env = yield* Flows.envelopeOfMelt(deps, p, held);
      if (env) yield* Flows.closeIfSpent(deps, env, "melt-paid");
      yield* records.settle(p, "paid");
      return new MeltReceipt({
        mint: p.mint,
        quoteId: p.quoteId,
        paidAmount: p.amount,
        feeReserve: p.feeReserve,
        feePaid: nonNeg(feePaid),
        changeAmount: nonNeg(chgAmt),
      });
    });
  const settleState = (
    w: Core.LoadedWallet,
    p: Flows.PendingMelt,
    st: QState,
    grace = false,
    limit = false,
  ): Effect.Effect<MeltReceipt, MeltError> =>
    gen(function* () {
      if (
        st === "PAID" &&
        (p.counter !== null ||
          Core.blankOutputCount(p.inputsTotal - p.amount) === 0)
      ) {
        const rec = reclaimChange(w, p);
        return yield* finishPaid(
          p,
          yield* limit ? rec.pipe(boundedMelt(p.mint)) : rec,
        );
      }
      if (st === "UNPAID") {
        if (grace && (yield* Core.nowSeconds) - p.createdAt < UNPAID_GRACE)
          return yield* pendingOf(p);
        yield* releaseIns(p, "unpaid", "melt-unpaid");
        return yield* payFail(p, "the lightning payment failed at the mint");
      }
      return yield* pendingOf(p);
    });
  const reserveBlanks = (
    scope: Core.CounterScope,
    blanks: number,
    start: Effect.Effect<number>,
    opts?: Core.KeyLeaseOptions,
  ) =>
    Core.withCounterLock(
      kv,
      scope,
      opts,
    )(
      Effect.tap(start, (c) =>
        Core.advanceCounterTo(kv, inspector, scope, c + blanks, "used"),
      ),
    );
  const execMelt = (
    w: Core.LoadedWallet,
    raw: MeltQuoteBolt11Response,
    inputs: ReadonlyArray<Proof>,
    started: Flows.PendingMelt,
  ): Effect.Effect<MeltReceipt, MeltError> =>
    gen(function* () {
      const scope: Core.CounterScope = {
        mint: started.mint,
        unit: started.unit,
        keysetId: started.keysetId,
      };
      const blanks = Core.blankOutputCount(
        started.inputsTotal - started.amount,
      );
      let [p, nextC, lastCol]: [Flows.PendingMelt, number | null, unknown] = [
        started,
        started.counter,
        null,
      ];
      const failRej = (f: D.MintRejected | D.MintUnreachable) =>
        andThen(
          releaseIns(p, "failed", "melt-rejected", encMeltErr(f)),
          fail(f),
        );
      for (let i = 0; i < 5; i += 1) {
        const c =
          nextC ??
          (yield* reserveBlanks(scope, blanks, Core.readCounter(kv, scope)));
        if (c !== p.counter) p = yield* records.withCounter(p, c);
        const res = yield* result(
          tryRaw(() =>
            w.meltProofsBolt11(raw, [...inputs], undefined, {
              type: "deterministic",
              counter: c,
            }),
          ),
        );
        if (Result.isSuccess(res)) {
          const st = stateOf(res.success.quote);
          if (st) emit(p, st);
          if (st === "PAID") {
            const chg = Array.isArray(res.success.change)
              ? Core.toDomainProofs(res.success.change)
              : null;
            return yield* finishPaid(p, chg ?? (yield* reclaimChange(w, p)));
          }
          if (st === "UNPAID") return yield* settleState(w, p, st);
          let last: QState = "PENDING";
          yield* Effect.sleep(MELT_POLL);
          const polled = yield* Core.pollUntil(
            map(
              result(checkMeltQ(w, p)),
              Result.match({
                onFailure: (): QState => null,
                onSuccess: (x) => {
                  const s = stateOf(x);
                  if (s && s !== last) emit(p, (last = s));
                  return s;
                },
              }),
            ),
            6,
            MELT_POLL,
            (s) => s === "PAID" || s === "UNPAID",
          );
          return yield* settleState(w, p, polled);
        }
        const err = res.failure;
        if (Core.isRecoverableOutputCollision(err)) {
          lastCol = err;
          if (i === 4) break;
          const retry = yield* result(
            reserveBlanks(
              scope,
              blanks,
              Core.recoverFromCollision(
                { kv, inspector, wallet: w, scope, fallbackBump: 64 },
                c,
                err,
              ),
            ),
          );
          if (Result.isFailure(retry)) {
            yield* releaseIns(p, "failed", "melt-rejected");
            return yield* retry.failure;
          }
          nextC = retry.success;
          continue;
        }
        const classified = Core.classifyMintError(scope.mint, err);
        if (classified._tag === "MintUnreachable") {
          const chk = yield* result(checkMeltQ(w, p));
          const st = Result.isSuccess(chk) ? stateOf(chk.success) : null;
          if (st) emit(p, st);
          return yield* settleState(w, p, st, true);
        }
        return yield* failRej(classified);
      }
      return yield* failRej(Core.classifyMintError(scope.mint, lastCol));
    });
  const withQuoteLease =
    (t: Target, q: MeltQuote) =>
    <A, E, R>(
      pay: Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E | D.PaymentFailed, R> =>
      gen(function* () {
        if (t.quoteId !== undefined) {
          const sent =
            (yield* records.hasLegacy(q.mint, q.quoteId)) ||
            (yield* operationStore.loadAll).some(
              (o) =>
                o.kind === "melt" &&
                o.mint === q.mint &&
                o.quoteId === q.quoteId &&
                (o.status === "pending" || o.status === "paid"),
            );
          if (sent)
            return yield* payFail(
              q,
              "the melt quote was already sent; nothing was sent",
            );
        }
        return yield* pay;
      }).pipe(
        Core.withMappedLease(kv, lockKey(q), () =>
          payFail(q, "the melt quote is being settled; nothing was sent"),
        ),
      );
  const payableQuote = (w: Core.LoadedWallet, t: Target) =>
    gen(function* () {
      const { quoteId } = t;
      const priced =
        quoteId === undefined
          ? yield* createQuoteAt(w, t)
          : yield* gen(function* () {
              const raw = yield* checkMeltQ(w, { mint: t.mint, quoteId });
              if (raw.request.toLowerCase() !== t.invoice.toLowerCase())
                return yield* mintRejected(
                  t.mint,
                  "melt quote does not match invoice",
                );
              return { raw, quote: yield* toMeltQuote(t.mint, raw) };
            });
      const { quote: q } = priced;
      if (stateOf(priced.raw) !== "UNPAID")
        return yield* payFail(
          q,
          "the melt quote is not unpaid; nothing was sent",
        );
      if (q.expiresAt !== null && (yield* Core.nowSeconds) > q.expiresAt)
        return yield* new D.QuoteExpired({ quoteId: q.quoteId, mint: t.mint });
      return priced;
    });
  const fundIns = (
    w: Core.LoadedWallet,
    scope: Core.CounterScope,
    amount: number,
    sel: Flows.SpendSelection,
    limit?: { readonly maxTotal: number; readonly quoteId: D.QuoteId },
  ): Effect.Effect<Funded, MeltError> =>
    gen(function* () {
      const spendCtx = Flows.spendCtxOf(deps, w, scope.mint, "melt");
      if (sel.available < amount)
        return yield* shortFunds(scope.mint, amount, sel.available);
      let offered = sel.spendable;
      if (limit) {
        const req = Core.feeInclusiveTotal(w, amount);
        const { send } = yield* Effect.try({
          try: () =>
            w.selectProofsToSend(
              sel.spendable.map(Core.toDomainProof),
              req,
              true,
            ),
          catch: (e) =>
            payFail(
              { mint: scope.mint, quoteId: limit.quoteId },
              `the melt inputs could not be priced (${Core.errorMessage(e, "unknown keyset")}); nothing was sent`,
            ),
        });
        const chosen = new Set(send.map((p) => p.secret));
        const picked = sel.spendable.filter((p) => chosen.has(p.secret));
        if (picked.length > 0) {
          const total = req + Core.inputFeeForProofs(w, send);
          if (total > limit.maxTotal)
            return yield* new D.MaxTotalExceeded({
              mint: scope.mint,
              total: amt(total),
              maxTotal: amt(limit.maxTotal),
            });
          offered = picked;
        }
      }
      const swapped = yield* Flows.swapProofsForAmount(
        { ...deps, wallet: w, scope },
        {
          amount: amt(amount),
          proofs: offered.map(Core.toDomainProof),
          available: Core.totalAmount(offered),
          includeFees: true,
        },
      );
      const inputs = Core.toDomainProofs(swapped.send);
      if (!inputs || inputs.length === 0)
        return yield* Flows.malformedSwapProofs(scope.mint);
      return { spendCtx, spendable: offered, swapped, inputs };
    });
  const runFunded = (
    w: Core.LoadedWallet,
    scope: Core.CounterScope,
    target: Target,
    raw: MeltQuoteBolt11Response,
    q: MeltQuote,
    funded: Funded | null,
    env?: EnvInputs,
  ): Effect.Effect<MeltReceipt, MeltError> =>
    gen(function* () {
      const inputs = [...(env?.proofs ?? []), ...(funded?.inputs ?? [])];
      const inputsTotal = Core.totalAmount(inputs);
      const counter = yield* reserveBlanks(
        scope,
        Core.blankOutputCount(inputsTotal - q.amount),
        Core.readCounter(kv, scope),
        { acquireTimeoutMs: 0 },
      ).pipe(Effect.catchTag("CounterLockTimeout", () => succeed(null)));
      const p = yield* records.create({
        quoteId: q.quoteId,
        mint: scope.mint,
        unit: sat,
        keysetId: scope.keysetId,
        invoice: target.invoice,
        amount: q.amount,
        feeReserve: q.feeReserve,
        inputsTotal: amt(inputsTotal),
        expiresAt: q.expiresAt,
        createdAt: yield* Core.nowUnix,
        counter,
        envelope: env?.tokenText ?? null,
      });
      if (env) yield* setState(env.held, "held", "melt", p.id);
      let swapFee = 0;
      if (funded) {
        const held = Core.toNewProofs(
          funded.swapped.send,
          p.mint,
          sat,
          "held",
          p.id,
        );
        if (!held) return yield* Flows.malformedSwapProofs(p.mint);
        const out = yield* Flows.settleSwap(
          funded.spendCtx,
          funded.spendable,
          funded.swapped,
          "melt-keep",
          [{ proofs: held, reason: "melt" }],
        );
        if (!out) return yield* Flows.malformedSwapProofs(p.mint);
        swapFee =
          Core.totalAmount(out.consumed) -
          Core.totalAmount(funded.inputs) -
          Core.totalAmount(out.freshKeep);
      }
      const receipt = yield* execMelt(w, raw, inputs, p);
      return new MeltReceipt({ ...receipt, swapFee: nonNeg(swapFee) });
    });
  const resumeOne = (
    listed: Flows.PendingMelt,
  ): Effect.Effect<MeltResumeResult | null> =>
    gen(function* () {
      const p = yield* records.read(listed.mint, listed.quoteId);
      if (!p) return null;
      const w = yield* instances.get(p.mint, p.unit);
      const st = stateOf(yield* checkMeltQ(w, p).pipe(boundedMelt(p.mint)));
      if (st) emit(p, st);
      const settled = yield* result(settleState(w, p, st, true, true));
      if (Result.isSuccess(settled))
        return meltResOf(p, "paid", settled.success);
      if (settled.failure._tag === "PaymentFailed")
        return meltResOf(p, "unpaid");
      if (settled.failure._tag === "PaymentPending")
        return meltResOf(p, "pending");
      return yield* settled.failure;
    }).pipe(
      ins("resume", {
        mint: listed.mint,
        quoteId: listed.quoteId,
        operationId: listed.id,
      }),
      Effect.catch(() => succeed(meltResOf(listed, "unresolved"))),
      Core.withKeyLease(kv, lockKey(listed), { acquireTimeoutMs: 0 }),
      Effect.catchTag("LeaseLockTimeout", () =>
        succeed(meltResOf(listed, "pending")),
      ),
    );
  const resumePending: Effect.Effect<ReadonlyArray<MeltResumeResult>> = gen(
    function* () {
      const out: MeltResumeResult[] = [];
      for (const l of yield* records.readAll) {
        const r = yield* resumeOne(l);
        if (r) out.push(r);
      }
      const closed = new Map(
        (yield* operationStore.loadAll)
          .filter((o) => o.kind === "melt" && o.status !== "pending")
          .map((o) => [o.id, o]),
      );
      const late = Core.groupBy(
        (yield* proofStore.loadUnspent).filter(
          (p) =>
            p.state === "held" &&
            p.operationId !== null &&
            closed.has(p.operationId),
        ),
        (p) => p.operationId,
      );
      for (const [id, ps] of late) {
        const m = id ? closed.get(id) : undefined;
        if (m)
          yield* Effect.ignore(
            m.status === "paid"
              ? setState(ps, "spent", "melt-late-input")
              : returnIns(
                  { mint: m.mint, envelope: m.tokenText },
                  ps,
                  "melt-late-input",
                ),
          );
      }
      return out;
    },
  ).pipe(ins("resumePending"));
  return {
    quote: (d: MeltDraft): Effect.Effect<MeltQuote, MeltError> =>
      flatMap(instances.get(d.mint, sat), (w) =>
        map(createQuoteAt(w, d), (r) => r.quote),
      ).pipe(ins("quote", { mint: d.mint })),
    cost: (
      q: MeltQuote,
    ): Effect.Effect<MeltCost, D.MintUnreachable | D.MintRejected> =>
      gen(function* () {
        const w = yield* instances.get(q.mint, sat);
        const avail = yield* Core.availableAt(proofStore, q.mint);
        const invTotal = q.amount + q.feeReserve;
        const maxTotal =
          Core.feeInclusiveTotal(w, invTotal) +
          Core.inputFeeForProofs(w, avail.map(Core.toDomainProof));
        return new MeltCost({
          quote: q,
          inputFee: nonNeg(maxTotal - invTotal),
          maxTotal: amt(maxTotal),
        });
      }).pipe(ins("cost", { mint: q.mint })),
    status: (q: MeltQuote) =>
      gen(function* () {
        const st = stateOf(
          yield* checkMeltQ(yield* instances.get(q.mint, sat), q),
        );
        if (st) emit(q, st);
        return st;
      }),
    melt: (d: MeltDraft): Effect.Effect<MeltReceipt, MeltError> =>
      gen(function* () {
        const w = yield* instances.get(d.mint, sat);
        const scope = yield* Core.scopeOf(d.mint, w);
        const [{ raw, quote: q }, sel] = yield* Effect.all(
          [
            payableQuote(w, d),
            Flows.selectSpendableProofs(
              Flows.spendCtxOf(deps, w, d.mint, "melt"),
            ),
          ],
          { concurrency: 2 },
        );
        const lim =
          d.maxTotal === undefined
            ? undefined
            : { maxTotal: d.maxTotal, quoteId: q.quoteId };
        return yield* flatMap(
          fundIns(w, scope, q.amount + q.feeReserve, sel, lim),
          (f) => runFunded(w, scope, d, raw, q, f),
        ).pipe(withQuoteLease(d, q));
      }).pipe(ins("melt", { mint: d.mint })),
    meltEnvelope: (
      d: EnvelopeMeltDraft,
    ): Effect.Effect<MeltReceipt, EnvelopeMeltError> =>
      Flows.withEnvelopeLease(
        kv,
        d,
      )(
        gen(function* () {
          const nf = new D.EnvelopeNotFound({ mint: d.mint, key: d.key });
          const env = yield* Flows.loadEnvelope(
            deps,
            d.mint,
            Flows.firstEnvelopeSecret(bip39Seed, d.key),
          );
          if (!env || env.operation.status !== "pending") return yield* nf;
          const held = Flows.heldRowsOf(
            yield* Flows.storedRowsOf(proofStore, env),
            env,
          );
          if (held.length !== env.proofs.length) return yield* nf;
          const w = yield* instances.get(d.mint, sat);
          const scope = yield* Core.scopeOf(d.mint, w);
          const [{ raw, quote: q }, sel] = yield* Effect.all(
            [
              payableQuote(w, d),
              result(
                Flows.selectSpendableProofs(
                  Flows.spendCtxOf(deps, w, d.mint, "melt"),
                ),
              ),
            ],
            { concurrency: 2 },
          );
          if (q.amount !== env.operation.amount)
            return yield* payFail(
              q,
              "the invoice does not ask for the envelope's amount",
            );
          return yield* gen(function* () {
            const extra = q.feeReserve + Core.inputFeeForProofs(w, env.proofs);
            const funded =
              extra > 0
                ? yield* fundIns(w, scope, extra, yield* Effect.fromResult(sel))
                : null;
            return yield* runFunded(w, scope, d, raw, q, funded, {
              proofs: env.proofs,
              held,
              tokenText: env.tokenText,
            });
          }).pipe(withQuoteLease(d, q));
        }),
      ).pipe(ins("meltEnvelope", { mint: d.mint, key: d.key })),
    resumePending,
  } as const;
});
/** Pays BOLT11 invoices from wallet balance or envelopes with NUT-08 change recovery. */
export class Melt extends Context.Service<Melt>()("linkshu/Melt", {
  make: makeMelt,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(Core.WalletInstances.layer),
  );
}

// --- Autoswap ---
export class AutoswapDraft extends S.Class<AutoswapDraft>("AutoswapDraft")({
  sourceMint: D.MintUrl,
  targetMint: D.MintUrl,
  amount: S.optional(D.Amount),
  maxFromSource: S.optional(D.Amount),
}) {}
export interface AutoswapEstimateOptions {
  readonly exact?: boolean;
}
export class AutoswapEstimate extends S.Class<AutoswapEstimate>(
  "AutoswapEstimate",
)({
  sourceMint: D.MintUrl,
  targetMint: D.MintUrl,
  amount: D.Amount,
  lightningFeeReserve: D.NonNegativeAmount,
  inputFee: D.NonNegativeAmount,
  totalFromSource: D.Amount,
}) {}
export class AutoswapReceipt extends S.Class<AutoswapReceipt>(
  "AutoswapReceipt",
)({
  sourceMint: D.MintUrl,
  targetMint: D.MintUrl,
  movedAmount: D.Amount,
  feePaid: D.NonNegativeAmount,
  operationId: D.OperationId,
}) {}
export class AutoswapClaimResult extends S.Class<AutoswapClaimResult>(
  "AutoswapClaimResult",
)({
  quoteId: D.QuoteId,
  targetMint: D.MintUrl,
  status: S.Literals(["claimed", "not-claimable-yet", "dropped"]),
  operationId: D.OperationId,
  amount: S.NullOr(D.Amount),
}) {}
export const AutoswapError = S.Union([
  D.InsufficientFunds,
  D.MaxTotalExceeded,
  D.MintUnreachable,
  D.MintRejected,
  D.PaymentFailed,
  D.PaymentPending,
  D.CounterLockTimeout,
]);
export type AutoswapError = typeof AutoswapError.Type;
export const AutoswapEstimateError = S.Union([
  D.InsufficientFunds,
  D.MintUnreachable,
  D.MintRejected,
]);
export type AutoswapEstimateError = typeof AutoswapEstimateError.Type;
export interface MintMovePlan {
  readonly fromMint: D.MintUrl;
  readonly toMint: D.MintUrl;
  readonly sourceBalance: number;
  readonly targetBalance: number;
  readonly maxBalanceAfterMove: number;
}
export interface PlanMintMoveArgs {
  readonly balances: ReadonlyArray<{
    readonly mint: D.MintUrl;
    readonly amount: number;
  }>;
  readonly toMint: D.MintUrl;
}
/** Plans sweeping the largest other mint's balance into `toMint`. Moves nothing. */
export const planMintMove = ({
  balances,
  toMint,
}: PlanMintMoveArgs): MintMovePlan | null => {
  let targetBalance = 0;
  let src: { mint: D.MintUrl; amount: number } | null = null;
  for (const b of balances) {
    const a = Number.isFinite(b.amount) && b.amount > 0 ? b.amount : 0;
    if (a === 0) continue;
    if (b.mint === toMint) targetBalance += a;
    else if (!src || a > src.amount) src = { mint: b.mint, amount: a };
  }
  return src
    ? {
        fromMint: src.mint,
        toMint,
        sourceBalance: src.amount,
        targetBalance,
        maxBalanceAfterMove: targetBalance + src.amount,
      }
    : null;
};
/** Whether `plan` makes `amount` payable when no single mint covers it now. */
export const mintMoveCovers = ({
  plan,
  amount,
  spendable,
}: {
  readonly plan: MintMovePlan | null;
  readonly amount: number;
  readonly spendable: number;
}) =>
  plan !== null &&
  Number.isFinite(amount) &&
  amount > spendable &&
  amount <= plan.maxBalanceAfterMove;
const MAX_ATTEMPTS = 4;
const asErr = (e: MeltError): AutoswapError =>
  e._tag === "QuoteExpired"
    ? payFail(e, "the source mint's melt quote expired before it was paid")
    : e;
const claimResOf = (
  p: Flows.PendingAutoswapClaim,
  status: AutoswapClaimResult["status"],
  c: Flows.ClaimedQuote | null = null,
) =>
  new AutoswapClaimResult({
    quoteId: p.quoteId,
    targetMint: p.mint,
    status,
    operationId: p.id,
    amount: c?.amount ?? null,
  });
const makeAutoswap = gen(function* () {
  const deps = yield* Core.walletDeps;
  const { kv, proofStore, instances, inspector } = deps;
  const ins = Core.makeIns(inspector, "autoswap");
  const melt = yield* Melt;
  const records = Flows.autoswapRecords(deps);
  const inFlight = Flows.makeHeldQuotes();
  const claimCtx = (
    wallet: Core.LoadedWallet,
  ): Flows.QuoteClaimContext<Flows.PendingAutoswapClaim> => ({
    kv,
    inspector,
    proofStore,
    wallet,
    reason: "autoswap",
    records,
  });
  const quoteSrcMelt = (d: AutoswapDraft, invoice: D.Bolt11Invoice) =>
    melt
      .quote(new MeltDraft({ mint: d.sourceMint, invoice }))
      .pipe(
        Effect.catch((e) =>
          e._tag === "MintUnreachable" || e._tag === "MintRejected"
            ? fail(e)
            : Effect.die(e),
        ),
      );
  const sourceCost = (q: MeltQuote) =>
    gen(function* () {
      const src = yield* instances.get(q.mint, sat);
      const worthy = Core.proofsWorthSpending(
        src,
        (yield* Core.availableAt(proofStore, q.mint)).map(Core.toDomainProof),
      );
      const i = Core.feeInclusiveTotal(src, q.amount + q.feeReserve);
      return i + Core.selectionInputFee(src, worthy, i);
    });
  const awaitClaimable = (
    w: Core.LoadedWallet,
    p: Flows.PendingAutoswapClaim,
  ) =>
    gen(function* () {
      let last: string | null = null;
      const st = yield* Core.pollUntil(
        map(Flows.checkMintQuote(w, p), (q) => {
          if (q.state !== last)
            Flows.emitQuoteState(inspector, "autoswap", p, (last = q.state));
          return q.state;
        }),
        6,
        MELT_POLL,
        (s) => s !== Flows.QUOTE_UNPAID,
      );
      if (st === Flows.QUOTE_UNPAID)
        return yield* payFail(
          p,
          "the melt settled but the target mint still reports its quote unpaid; the pending claim resumes it",
        );
      return yield* Flows.claimMintQuote(claimCtx(w), p);
    });
  const swapAmount = (
    d: AutoswapDraft,
    target: Core.LoadedWallet,
    keysetId: D.KeysetId,
    amount: number,
    inputFee: number,
    maxFromSource: number | undefined,
    prepared?: Flows.DecodedMintQuote,
  ): Effect.Effect<
    Result.Result<AutoswapReceipt, D.InsufficientFunds>,
    AutoswapError
  > =>
    gen(function* () {
      const q =
        prepared ??
        (yield* Flows.createMintQuote(target, d.targetMint, amount));
      const held = { mint: d.targetMint, quoteId: q.quoteId };
      return yield* Effect.acquireUseRelease(
        Effect.sync(() => inFlight.hold(held)),
        () =>
          gen(function* () {
            let meltDraft = new MeltDraft({
              mint: d.sourceMint,
              invoice: q.invoice,
            });
            if (maxFromSource !== undefined) {
              const mq = yield* melt
                .quote(meltDraft)
                .pipe(Effect.mapError(asErr));
              const maxTotal = yield* sourceCost(mq);
              if (maxTotal > maxFromSource)
                return Result.fail(
                  shortFunds(
                    d.sourceMint,
                    Math.max(maxTotal - inputFee, 1),
                    maxFromSource,
                  ),
                );
              meltDraft = new MeltDraft({
                mint: d.sourceMint,
                invoice: q.invoice,
                quoteId: mq.quoteId,
                maxTotal: amt(maxFromSource),
              });
            }
            const rec = yield* records.create({
              quoteId: q.quoteId,
              mint: d.targetMint,
              unit: sat,
              keysetId,
              amount: amt(amount),
              invoice: q.invoice,
              sourceMint: d.sourceMint,
              expiresAt: q.expiresAt,
              createdAt: yield* Core.nowUnix,
              counter: null,
            });
            Flows.emitQuoteState(inspector, "autoswap", rec, q.state);
            const paid = yield* result(melt.melt(meltDraft));
            if (Result.isFailure(paid)) {
              const e = paid.failure;
              if (e._tag === "InsufficientFunds") {
                yield* records.settle(rec, "failed");
                return Result.fail(e);
              }
              if (
                maxFromSource !== undefined &&
                e._tag === "MaxTotalExceeded"
              ) {
                yield* records.settle(rec, "failed");
                return yield* e;
              }
              return yield* fail(asErr(e));
            }
            const claimed = yield* awaitClaimable(target, rec);
            return Result.succeed(
              new AutoswapReceipt({
                sourceMint: d.sourceMint,
                targetMint: d.targetMint,
                movedAmount: claimed.amount,
                feePaid: paid.success.feePaid,
                operationId: claimed.operationId,
              }),
            );
          }),
        () => inFlight.release(held),
      );
    });
  const priceMove = (
    d: AutoswapDraft,
    target: Core.LoadedWallet,
    a: number,
  ): Effect.Effect<AutoswapEstimate, AutoswapEstimateError> =>
    gen(function* () {
      const mq = yield* quoteSrcMelt(
        d,
        (yield* Flows.createMintQuote(target, d.targetMint, a)).invoice,
      );
      const total = yield* sourceCost(mq);
      return new AutoswapEstimate({
        sourceMint: d.sourceMint,
        targetMint: d.targetMint,
        amount: amt(a),
        lightningFeeReserve: mq.feeReserve,
        inputFee: nonNeg(total - mq.amount - mq.feeReserve),
        totalFromSource: amt(total),
      });
    });
  const expOrKeep = (p: Flows.PendingAutoswapClaim) =>
    flatMap(Core.nowSeconds, (now) =>
      now > records.deadlineOf(p)
        ? Effect.as(records.settle(p, "failed"), claimResOf(p, "dropped"))
        : succeed(claimResOf(p, "not-claimable-yet")),
    );
  const resumeOne = (p: Flows.PendingAutoswapClaim) =>
    gen(function* () {
      const w = yield* instances.get(p.mint, p.unit);
      const { state } = yield* Flows.checkMintQuote(w, p);
      Flows.emitQuoteState(inspector, "autoswap", p, state);
      if (state === Flows.QUOTE_UNPAID) return yield* expOrKeep(p);
      return yield* Flows.claimMintQuote(claimCtx(w), p).pipe(
        map((c) => claimResOf(p, "claimed", c)),
        Effect.catch((e) =>
          e._tag === "MintRejected"
            ? expOrKeep(p)
            : succeed(claimResOf(p, "not-claimable-yet")),
        ),
      );
    }).pipe(Effect.catch(() => succeed(claimResOf(p, "not-claimable-yet"))));
  const meta = (d: AutoswapDraft) => ({
    sourceMint: d.sourceMint,
    targetMint: d.targetMint,
    amount: d.amount ?? null,
  });
  return {
    claim: (d: AutoswapDraft): Effect.Effect<AutoswapReceipt, AutoswapError> =>
      gen(function* () {
        const src = yield* instances.get(d.sourceMint, sat);
        const target = yield* instances.get(d.targetMint, sat);
        const ksId = yield* Core.boundKeysetId(d.targetMint, target);
        const selSrc = Flows.selectSpendableProofs(
          Flows.spendCtxOf(deps, src, d.sourceMint, "autoswap"),
        );
        const max = d.maxFromSource;
        const feeOf = (ps: ReadonlyArray<D.StoredProof>, a: number) =>
          max === undefined
            ? Core.inputFeeAllowance(src, ps.length)
            : Core.selectionInputFee(src, ps.map(Core.toDomainProof), a);
        if (d.amount !== undefined) {
          const [sel, q] = yield* Effect.all(
            [selSrc, Flows.createMintQuote(target, d.targetMint, d.amount)],
            { concurrency: 2 },
          );
          const fee = feeOf(sel.spendable, d.amount);
          if (d.amount + fee > sel.available)
            return yield* shortFunds(
              d.sourceMint,
              d.amount + fee,
              sel.available,
            );
          return yield* Effect.fromResult(
            yield* swapAmount(d, target, ksId, d.amount, fee, max, q),
          );
        }
        const sel = yield* selSrc;
        const budget =
          max === undefined ? sel.available : Math.min(sel.available, max);
        const fee = feeOf(sel.spendable, budget);
        let [a, shortfall]: [number, D.InsufficientFunds | null] = [
          budget - fee,
          null,
        ];
        for (let i = 0; i < MAX_ATTEMPTS && a > 0; i += 1) {
          const res = yield* swapAmount(d, target, ksId, a, fee, max);
          if (Result.isSuccess(res)) return res.success;
          shortfall = res.failure;
          a = Math.min(
            res.failure.available - (res.failure.required - a) - fee,
            a - 1,
          );
        }
        return yield* shortfall ??
          shortFunds(d.sourceMint, Math.max(fee, 1), budget);
      }).pipe(ins("claim", meta(d))),
    estimate: (
      d: AutoswapDraft,
      opts?: AutoswapEstimateOptions,
    ): Effect.Effect<AutoswapEstimate, AutoswapEstimateError> =>
      gen(function* () {
        const src = yield* instances.get(d.sourceMint, sat);
        const target = yield* instances.get(d.targetMint, sat);
        const cands = yield* Core.availableAt(proofStore, d.sourceMint);
        if (opts?.exact !== true) {
          const avail = Core.totalAmount(cands);
          const fee = Core.inputFeeAllowance(src, cands.length);
          const a = d.amount ?? avail - fee;
          if (a <= 0 || a + fee > avail)
            return yield* shortFunds(d.sourceMint, Math.max(a, 1) + fee, avail);
          const mq = yield* quoteSrcMelt(
            d,
            (yield* Flows.createMintQuote(target, d.targetMint, a)).invoice,
          );
          return new AutoswapEstimate({
            sourceMint: d.sourceMint,
            targetMint: d.targetMint,
            amount: amt(a),
            lightningFeeReserve: mq.feeReserve,
            inputFee: nonNeg(fee),
            totalFromSource: amt(a + mq.feeReserve + fee),
          });
        }
        const spendable = Core.totalAmount(
          Core.proofsWorthSpending(src, cands.map(Core.toDomainProof)),
        );
        const a = d.amount ?? spendable;
        if (a <= 0 || a > spendable)
          return yield* shortFunds(d.sourceMint, Math.max(a, 1), spendable);
        if (d.amount !== undefined) return yield* priceMove(d, target, a);
        const fits = (p: AutoswapEstimate) => p.totalFromSource <= spendable;
        let over = yield* priceMove(d, target, spendable);
        if (fits(over)) return over;
        let fit: AutoswapEstimate;
        for (let i = 1; ; i += 1) {
          const next = over.amount - (over.totalFromSource - spendable);
          if (next <= 0 || i >= MAX_ATTEMPTS)
            return yield* shortFunds(
              d.sourceMint,
              over.totalFromSource,
              spendable,
            );
          const priced: AutoswapEstimate = yield* priceMove(d, target, next);
          if (fits(priced)) {
            fit = priced;
            break;
          }
          over = priced;
        }
        while (over.amount - fit.amount > 1) {
          const priced: AutoswapEstimate = yield* priceMove(
            d,
            target,
            Math.floor((fit.amount + over.amount) / 2),
          );
          if (fits(priced)) fit = priced;
          else over = priced;
        }
        return fit;
      }).pipe(ins("estimate", meta(d))),
    resumePendingClaims: flatMap(records.readAll, (listed) =>
      map(
        Effect.forEach(listed, (item) =>
          inFlight.holding(
            item,
            flatMap(records.read(item.mint, item.quoteId), (p) =>
              p ? map(resumeOne(p), (r) => [r]) : succeed([]),
            ),
            succeed([]),
          ),
        ),
        (rs): ReadonlyArray<AutoswapClaimResult> => rs.flat(),
      ),
    ).pipe(ins("resumePendingClaims")),
  } as const;
});
/** Moves funds between mints via Lightning with crash-resumable target claims. */
export class Autoswap extends Context.Service<Autoswap>()("linkshu/Autoswap", {
  make: makeAutoswap,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide([Core.WalletInstances.layer, Melt.layer]),
  );
}

// --- Topup ---
export class TopupDraft extends S.Class<TopupDraft>("TopupDraft")({
  mint: D.MintUrl,
  amount: D.Amount,
  description: S.optional(S.NonEmptyString),
}) {}
const qFields = {
  quoteId: D.QuoteId,
  mint: D.MintUrl,
  amount: D.Amount,
  invoice: D.Bolt11Invoice,
  expiresAt: S.NullOr(D.UnixSeconds),
  locked: S.Boolean,
};
export class TopupQuote extends S.Class<TopupQuote>("TopupQuote")(qFields) {}
export class TopupReceipt extends S.Class<TopupReceipt>("TopupReceipt")({
  operationId: D.OperationId,
  tokenText: D.TokenText,
  mint: D.MintUrl,
  amount: D.Amount,
  quoteId: D.QuoteId,
}) {}
export const TopupError = S.Union([
  D.MintUnreachable,
  D.MintRejected,
  D.QuoteExpired,
  D.QuoteAlreadyIssued,
  D.CounterLockTimeout,
]);
export type TopupError = typeof TopupError.Type;
export class PaidQuoteDraft extends S.Class<PaidQuoteDraft>("PaidQuoteDraft")(
  qFields,
) {}
export const QuoteLockingKey = S.String.pipe(
  S.check(S.isPattern(/^[0-9a-f]{64}$/)),
  S.brand("QuoteLockingKey"),
);
export type QuoteLockingKey = typeof QuoteLockingKey.Type;
export interface TopupLockingOptions {
  readonly lockingKey?: QuoteLockingKey | undefined;
}
export const TopupAdoptError = S.Union([
  D.MintUnreachable,
  D.MintRejected,
  D.QuoteAlreadyIssued,
  D.QuoteInProgress,
  D.CounterLockTimeout,
]);
export type TopupAdoptError = typeof TopupAdoptError.Type;
export interface TopupHandle {
  readonly quote: TopupQuote;
  readonly result: Effect.Effect<TopupReceipt, TopupError>;
}
const TOPUP_POLL = Duration.seconds(5);
const mintCfg = (
  p: Pick<Flows.PendingTopup, "mint" | "locked">,
  opts: TopupLockingOptions,
): Effect.Effect<MintProofsConfig | undefined, D.MintRejected> =>
  !p.locked
    ? succeed(undefined)
    : opts.lockingKey === undefined
      ? fail(
          mintRejected(
            p.mint,
            "quote is locked to a key this wallet was not given",
          ),
        )
      : succeed({ privkey: opts.lockingKey });
const makeTopup = gen(function* () {
  const deps = yield* Core.walletDeps;
  const { kv, proofStore, instances, inspector } = deps;
  const ins = Core.makeIns(inspector, "topup");
  const records = Flows.topupRecords(deps);
  const watched = Flows.makeHeldQuotes();
  const pollSettled = (w: Core.LoadedWallet, p: Flows.PendingTopup) =>
    gen(function* () {
      let [last, fails]: [string | null, number] = [null, 0];
      for (;;) {
        const res = yield* result(Flows.checkMintQuote(w, p));
        if (Result.isFailure(res)) {
          if (res.failure._tag === "MintRejected" || ++fails >= 10)
            return yield* res.failure;
        } else {
          fails = 0;
          const { state } = res.success;
          if (state !== last)
            Flows.emitQuoteState(inspector, "topup", p, (last = state));
          if (state !== Flows.QUOTE_UNPAID) return;
          if ((yield* Core.nowSeconds) > records.deadlineOf(p))
            return yield* new D.QuoteExpired({
              quoteId: p.quoteId,
              mint: p.mint,
            });
        }
        const age = (yield* Core.nowSeconds) - p.createdAt;
        yield* Effect.sleep(
          age < 300
            ? TOPUP_POLL
            : age < 3600
              ? Duration.minutes(1)
              : Duration.minutes(5),
        );
      }
    });
  const mintUnderLock = (
    w: Core.LoadedWallet,
    p: Flows.PendingTopup,
    mintConfig: MintProofsConfig | undefined,
  ) =>
    Flows.claimMintQuote(
      {
        kv,
        inspector,
        proofStore,
        wallet: w,
        reason: "topup",
        mintConfig,
        records,
      },
      p,
    ).pipe(
      map((c) => new TopupReceipt({ ...c, mint: p.mint, quoteId: p.quoteId })),
      Effect.catchIf(
        (e) => e instanceof Flows.QuoteIssuedElsewhere,
        (e) =>
          andThen(
            records.settle(p, "failed", e.detail),
            new D.QuoteAlreadyIssued({ quoteId: p.quoteId, mint: p.mint }),
          ),
      ),
    );
  const complete = (
    p: Flows.PendingTopup,
    opts: TopupLockingOptions,
  ): Effect.Effect<TopupReceipt, TopupError> =>
    gen(function* () {
      const cfg = yield* mintCfg(p, opts);
      const w = yield* instances.get(p.mint, p.unit);
      for (;;) {
        const poll = pollSettled(w, p);
        yield* Flows.supportsMintQuoteSubscription(w, p.unit)
          ? Effect.raceFirst(
              poll,
              Flows.awaitMintQuoteSettled(w, p).pipe(
                map((q) =>
                  Flows.emitQuoteState(
                    inspector,
                    "topup",
                    p,
                    q.state,
                    "subscription",
                  ),
                ),
                Effect.catch(() => Effect.never),
              ),
            )
          : poll;
        const res = yield* result(mintUnderLock(w, p, cfg));
        if (Result.isSuccess(res)) return res.success;
        if (!(res.failure instanceof Flows.UnpaidMintQuote))
          return yield* res.failure;
        Flows.emitQuoteState(inspector, "topup", p, Flows.QUOTE_UNPAID);
        yield* Effect.sleep(TOPUP_POLL);
      }
    }).pipe(
      Effect.tapError((e) =>
        e._tag === "QuoteExpired" && p.counter === null
          ? records.settle(p, "failed")
          : Effect.void,
      ),
      ins(
        "complete",
        { mint: p.mint, quoteId: p.quoteId, amount: p.amount },
        Core.redactReceipt,
      ),
    );
  const watch = (
    p: Flows.PendingTopup,
    opts: TopupLockingOptions,
  ): Effect.Effect<TopupHandle, never, Scope.Scope> =>
    map(
      Effect.forkScoped(
        Effect.ensuring(
          andThen(Effect.yieldNow, complete(p, opts)),
          watched.release(p),
        ),
        { startImmediately: true },
      ),
      (fiber) => ({ quote: new TopupQuote(p), result: Fiber.join(fiber) }),
    );
  return {
    start: (
      d: TopupDraft,
      opts: TopupLockingOptions = {},
    ): Effect.Effect<
      TopupHandle,
      D.MintUnreachable | D.MintRejected,
      Scope.Scope
    > =>
      gen(function* () {
        const w = yield* instances.get(d.mint, sat);
        const keysetId = yield* Core.boundKeysetId(d.mint, w);
        const desc =
          d.description &&
          w.getMintInfo().supportsNut04Description("bolt11", sat)
            ? d.description
            : undefined;
        const pub =
          opts.lockingKey && Core.supportsNut(w, 20)
            ? bytesToHex(getPubKeyFromPrivKey(hexToBytes(opts.lockingKey)))
            : null;
        const raw = yield* mintCall(d.mint, () =>
          pub
            ? w.createLockedMintQuote(d.amount, pub, desc)
            : w.createMintQuoteBolt11(d.amount, desc),
        );
        const q = yield* Flows.decodeMintQuote(d.mint, raw);
        const createdAt = yield* Core.nowUnix;
        const held = { mint: d.mint, quoteId: q.quoteId };
        return yield* Effect.uninterruptibleMask((restore) =>
          gen(function* () {
            watched.hold(held);
            const p = yield* restore(
              records.create({
                ...q,
                mint: d.mint,
                unit: sat,
                keysetId,
                amount: d.amount,
                locked: pub !== null,
                createdAt,
                counter: null,
              }),
            ).pipe(Effect.onError(() => watched.release(held)));
            Flows.emitQuoteState(inspector, "topup", p, q.state);
            return yield* watch(p, opts);
          }),
        );
      }).pipe(
        ins("start", { mint: d.mint, amount: d.amount }, ({ quote }) =>
          Struct.omit(quote, ["invoice"]),
        ),
      ),
    adopt: (
      d: PaidQuoteDraft,
      opts: TopupLockingOptions = {},
    ): Effect.Effect<TopupReceipt, TopupAdoptError> =>
      watched
        .holding(
          d,
          gen(function* () {
            const w = yield* instances.get(d.mint, sat);
            const existing = yield* records.read(d.mint, d.quoteId);
            if (existing)
              return yield* mintUnderLock(
                w,
                existing,
                yield* mintCfg(existing, opts),
              );
            const keysetId = yield* Core.boundKeysetId(d.mint, w);
            const cfg = yield* mintCfg(d, opts);
            const rec = {
              ...d,
              unit: sat,
              keysetId,
              createdAt: yield* Core.nowUnix,
              counter: null,
            };
            const q = yield* Flows.checkMintQuote(w, rec);
            Flows.emitQuoteState(inspector, "topup", rec, q.state);
            if (q.state === Flows.QUOTE_ISSUED)
              return yield* new D.QuoteAlreadyIssued({
                quoteId: d.quoteId,
                mint: d.mint,
              });
            if (q.state === Flows.QUOTE_UNPAID)
              return yield* mintRejected(
                d.mint,
                "mint reports the adopted quote as unpaid",
              );
            return yield* mintUnderLock(w, yield* records.create(rec), cfg);
          }),
          fail(new D.QuoteInProgress({ quoteId: d.quoteId, mint: d.mint })),
        )
        .pipe(
          ins(
            "adopt",
            {
              mint: d.mint,
              quoteId: d.quoteId,
              amount: d.amount,
              locked: d.locked,
            },
            Core.redactReceipt,
          ),
        ),
    resumePending: (
      opts: TopupLockingOptions = {},
    ): Effect.Effect<ReadonlyArray<TopupHandle>, never, Scope.Scope> =>
      Effect.uninterruptible(
        flatMap(watched.holdPending(records), (ps) =>
          Effect.forEach(ps, (r) => watch(r, opts)),
        ),
      ).pipe(
        ins("resumePending", {}, (hs) => ({
          resumed: hs.map((h) => h.quote.quoteId),
        })),
      ),
  } as const;
});
/** Self-recovering Lightning topup with NUT-17 subscription + polling and NUT-20 locking. */
export class Topup extends Context.Service<Topup>()("linkshu/Topup", {
  make: makeTopup,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(Core.WalletInstances.layer),
  );
}
