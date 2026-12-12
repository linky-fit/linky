import type { MeltQuoteBolt11Response, SendResponse } from "@cashu/cashu-ts";
import { Context, Duration, Effect, Layer, Result, Schema as S } from "effect";
import * as D from "../domain";
import * as Env from "../envelope/Envelope";
import * as Core from "../internal/core";
import * as Quotes from "../internal/quotes";
import * as Spend from "../internal/spend";
import * as Mints from "../mint/Mints";
import { CashuSeed, type StoredOperation, type StoredProof } from "../ports";
import { toDomainProofs, type Proof } from "../token/codec";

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
export class MeltReceipt extends S.Class<MeltReceipt>("MeltReceipt")({
  mint: D.MintUrl,
  quoteId: D.QuoteId,
  paidAmount: D.Amount,
  feeReserve: D.NonNegativeAmount,
  feePaid: D.NonNegativeAmount,
  changeAmount: D.NonNegativeAmount,
  swapFee: D.NonNegativeAmount.pipe(
    S.withDecodingDefaultType(Effect.succeed(D.NonNegativeAmount.make(0))),
    S.withConstructorDefault(Effect.succeed(D.NonNegativeAmount.make(0))),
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
// Mirrors cashu-ts prepareMelt NUT-08 blank output count so counters advance before response.
export const blankOutputCount = (excess: number): number => {
  const v = Number.isFinite(excess) && excess > 0 ? Math.trunc(excess) : 0;
  return v <= 0 ? 0 : Math.max(0, Math.ceil(Math.log2(v)) || 1);
};
const POLL = Duration.millis(500);
const TIMEOUT = Duration.seconds(30);
// Mint reports UNPAID until the melt request arrives; guard synced records.
const UNPAID_GRACE = 120;
const decAmt = S.decodeUnknownOption(D.Amount);
const decRes = S.decodeUnknownOption(D.NonNegativeAmount);
const decExp = S.decodeUnknownOption(D.UnixSeconds);
const decState = S.decodeUnknownOption(
  S.Literals(["UNPAID", "PENDING", "PAID"]),
);
type QState = "UNPAID" | "PENDING" | "PAID" | null;
const encErr = S.encodeSync(
  S.fromJsonString(S.Union([D.MintRejected, D.MintUnreachable])),
);
const toMeltQuote = (
  mint: D.MintUrl,
  raw: MeltQuoteBolt11Response,
): Effect.Effect<MeltQuote, D.MintRejected> => {
  const qid = Quotes.decodeQuoteId(raw.quote);
  const amt = decAmt(Core.cashuAmountToNumber(raw.amount));
  const res = decRes(Core.cashuAmountToNumber(raw.fee_reserve));
  if (qid._tag === "None" || amt._tag === "None" || res._tag === "None")
    return Effect.fail(
      Mints.mintRejected(mint, "mint returned a malformed melt quote"),
    );
  const exp = decExp(raw.expiry);
  return Effect.succeed(
    new MeltQuote({
      quoteId: qid.value,
      mint,
      amount: amt.value,
      feeReserve: res.value,
      expiresAt: exp._tag === "Some" ? exp.value : null,
    }),
  );
};
const stateOf = (raw: MeltQuoteBolt11Response): QState => {
  const d = decState(
    typeof raw.state === "string" ? raw.state.trim().toUpperCase() : raw.state,
  );
  return d._tag === "Some" ? d.value : null;
};
const lockKey = (q: {
  readonly mint: D.MintUrl;
  readonly quoteId: D.QuoteId;
}) =>
  "linkshu.meltLock." + [q.mint, q.quoteId].map(encodeURIComponent).join(".");
const pendingOf = (p: Quotes.PendingMelt) =>
  new D.PaymentPending({
    mint: p.mint,
    quoteId: p.quoteId,
    operationId: p.id,
    amount: p.amount,
  });
type Target = {
  readonly mint: D.MintUrl;
  readonly invoice: D.Bolt11Invoice;
  readonly quoteId?: D.QuoteId | undefined;
  readonly amount?: D.Amount | undefined;
};
type Funded = {
  readonly spendCtx: Spend.SpendContext;
  readonly spendable: ReadonlyArray<StoredProof>;
  readonly swapped: SendResponse;
  readonly inputs: ReadonlyArray<Proof>;
};
const makeMelt = Effect.gen(function* () {
  const deps = yield* Mints.walletDeps;
  const { kv, proofStore, operationStore, instances, inspector } = deps;
  const { bip39Seed } = yield* CashuSeed;
  const records = Quotes.meltRecords(deps);
  const emit = (
    q: { readonly quoteId: D.QuoteId; readonly mint: D.MintUrl },
    s: string,
  ) => Quotes.emitQuoteState(inspector, "melt", q, s);
  const checkQ = (
    w: Mints.LoadedWallet,
    q: { readonly quoteId: D.QuoteId; readonly mint: D.MintUrl },
  ) => Mints.mintCall(q.mint, () => w.checkMeltQuoteBolt11(q.quoteId));
  const heldOf = (p: Quotes.PendingMelt) =>
    Effect.map(proofStore.findByOperation(p.id), (ps) =>
      ps.filter((x) => x.state === "held"),
    );
  const returnIns = (
    m: Env.MeltOfEnvelope,
    ins: ReadonlyArray<StoredProof>,
    reason: string,
  ) =>
    Effect.flatMap(Env.returnToEnvelope(deps, m, ins, reason), (r) =>
      Core.setProofState(deps, r, "available", reason, null),
    );
  const releaseIns = (
    p: Quotes.PendingMelt,
    st: "unpaid" | "failed",
    reason: string,
    err?: string,
  ) =>
    Effect.andThen(
      Effect.flatMap(heldOf(p), (ins) => returnIns(p, ins, reason)),
      records.settle(p, st, err),
    );
  const createQuoteAt = (w: Mints.LoadedWallet, t: Target) =>
    Effect.gen(function* () {
      const raw = yield* Mints.mintCall(t.mint, () =>
        t.amount === undefined
          ? w.createMeltQuoteBolt11(t.invoice)
          : w.createMeltQuoteBolt11(t.invoice, t.amount * 1000),
      );
      const q = yield* toMeltQuote(t.mint, raw);
      if (t.amount !== undefined && q.amount !== t.amount)
        return yield* Mints.mintRejected(
          t.mint,
          "melt quote does not match the requested amount",
        );
      emit(q, raw.state);
      return { raw, quote: q };
    });
  const reclaimChange = (w: Mints.LoadedWallet, p: Quotes.PendingMelt) =>
    Effect.gen(function* () {
      const blanks = blankOutputCount(p.inputsTotal - p.amount);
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
  const finishPaid = (
    p: Quotes.PendingMelt,
    chg: ReadonlyArray<Proof>,
  ): Effect.Effect<MeltReceipt, D.MintRejected> =>
    Effect.gen(function* () {
      const chgAmt = Core.totalAmount(chg);
      const feePaid = p.inputsTotal - p.amount - chgAmt;
      if (feePaid < 0)
        return yield* Mints.mintRejected(
          p.mint,
          "mint returned more change than the melt inputs held",
        );
      const ins = yield* heldOf(p);
      const fresh = yield* Core.filterUnknown(proofStore, chg);
      yield* Core.bookProofs(
        deps,
        [
          {
            proofs: Core.domainToNewProofs(
              fresh,
              p.mint,
              p.unit,
              "available",
              null,
            ),
            reason: "melt-change",
          },
        ],
        [{ proofs: ins, state: "spent", reason: "melt-paid" }],
      );
      const env = yield* Env.envelopeOfMelt(deps, p, ins);
      if (env) yield* Env.closeIfSpent(deps, env, "melt-paid");
      yield* records.settle(p, "paid");
      return new MeltReceipt({
        mint: p.mint,
        quoteId: p.quoteId,
        paidAmount: p.amount,
        feeReserve: p.feeReserve,
        feePaid: D.NonNegativeAmount.make(feePaid),
        changeAmount: D.NonNegativeAmount.make(chgAmt),
      });
    });
  const settleState = (
    w: Mints.LoadedWallet,
    p: Quotes.PendingMelt,
    st: QState,
    grace = false,
    timeout?: Duration.Input,
  ): Effect.Effect<MeltReceipt, MeltError> =>
    Effect.gen(function* () {
      if (
        st === "PAID" &&
        (p.counter !== null || blankOutputCount(p.inputsTotal - p.amount) === 0)
      ) {
        const rec = reclaimChange(w, p);
        const chg = yield* timeout === undefined
          ? rec
          : rec.pipe(
              Mints.boundedMintCall(
                p.mint,
                timeout,
                "the mint did not answer in time",
              ),
            );
        return yield* finishPaid(p, chg);
      }
      if (st === "UNPAID") {
        if (grace && (yield* Core.nowSeconds) - p.createdAt < UNPAID_GRACE)
          return yield* Effect.fail(pendingOf(p));
        yield* releaseIns(p, "unpaid", "melt-unpaid");
        return yield* new D.PaymentFailed({
          mint: p.mint,
          quoteId: p.quoteId,
          detail: "the lightning payment failed at the mint",
        });
      }
      return yield* Effect.fail(pendingOf(p));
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
    w: Mints.LoadedWallet,
    raw: MeltQuoteBolt11Response,
    inputs: ReadonlyArray<Proof>,
    started: Quotes.PendingMelt,
  ): Effect.Effect<MeltReceipt, MeltError> =>
    Effect.gen(function* () {
      const scope: Core.CounterScope = {
        mint: started.mint,
        unit: started.unit,
        keysetId: started.keysetId,
      };
      const blanks = blankOutputCount(started.inputsTotal - started.amount);
      let p = started;
      let nextC = p.counter;
      let lastCol: unknown = null;
      const failRej = (f: D.MintRejected | D.MintUnreachable) =>
        Effect.andThen(
          releaseIns(p, "failed", "melt-rejected", encErr(f)),
          Effect.fail(f),
        );
      for (let i = 0; i < 5; i += 1) {
        const c =
          nextC ??
          (yield* reserveBlanks(scope, blanks, Core.readCounter(kv, scope)));
        if (c !== p.counter) p = yield* records.withCounter(p, c);
        const res = yield* Effect.result(
          Core.tryRaw(() =>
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
              ? toDomainProofs(res.success.change)
              : null;
            return yield* finishPaid(p, chg ?? (yield* reclaimChange(w, p)));
          }
          if (st === "UNPAID") return yield* settleState(w, p, st);
          let last: QState = "PENDING";
          yield* Effect.sleep(POLL);
          const polled = yield* Core.pollUntil(
            Effect.map(
              Effect.result(checkQ(w, p)),
              Result.match({
                onFailure: (): QState => null,
                onSuccess: (x) => {
                  const s = stateOf(x);
                  if (s && s !== last) emit(p, (last = s));
                  return s;
                },
              }),
            ),
            {
              attempts: 6,
              interval: POLL,
              settled: (s) => s === "PAID" || s === "UNPAID",
            },
          );
          return yield* settleState(w, p, polled);
        }
        const err = res.failure;
        if (Core.isRecoverableOutputCollision(err)) {
          lastCol = err;
          if (i === 4) break;
          const retry = yield* Effect.result(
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
            return yield* Effect.fail(retry.failure);
          }
          nextC = retry.success;
          continue;
        }
        const fail = Mints.classifyMintError(scope.mint, err);
        if (fail._tag === "MintUnreachable") {
          const chk = yield* Effect.result(checkQ(w, p));
          const st = Result.isSuccess(chk) ? stateOf(chk.success) : null;
          if (st) emit(p, st);
          return yield* settleState(w, p, st, true);
        }
        return yield* failRej(fail);
      }
      return yield* failRej(Mints.classifyMintError(scope.mint, lastCol));
    });
  const withQuoteLease =
    (t: Target, q: MeltQuote) =>
    <A, E, R>(
      pay: Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E | D.PaymentFailed, R> => {
      const notSent = (detail: string) =>
        new D.PaymentFailed({ mint: q.mint, quoteId: q.quoteId, detail });
      return Effect.gen(function* () {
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
            return yield* notSent(
              "the melt quote was already sent; nothing was sent",
            );
        }
        return yield* pay;
      }).pipe(
        Core.withKeyLease(kv, lockKey(q)),
        Effect.catchIf(
          (e) => e instanceof Core.LeaseLockTimeout,
          () =>
            Effect.fail(
              notSent("the melt quote is being settled; nothing was sent"),
            ),
        ),
      );
    };
  const payableQuote = (w: Mints.LoadedWallet, t: Target) =>
    Effect.gen(function* () {
      const { quoteId } = t;
      const priced =
        quoteId === undefined
          ? yield* createQuoteAt(w, t)
          : yield* Effect.gen(function* () {
              const raw = yield* checkQ(w, { mint: t.mint, quoteId });
              if (raw.request.toLowerCase() !== t.invoice.toLowerCase())
                return yield* Mints.mintRejected(
                  t.mint,
                  "melt quote does not match invoice",
                );
              return { raw, quote: yield* toMeltQuote(t.mint, raw) };
            });
      const { quote: q } = priced;
      if (stateOf(priced.raw) !== "UNPAID")
        return yield* new D.PaymentFailed({
          mint: q.mint,
          quoteId: q.quoteId,
          detail: "the melt quote is not unpaid; nothing was sent",
        });
      if (q.expiresAt !== null && (yield* Core.nowSeconds) > q.expiresAt)
        return yield* new D.QuoteExpired({ quoteId: q.quoteId, mint: t.mint });
      return priced;
    });
  const fundIns = (
    w: Mints.LoadedWallet,
    scope: Core.CounterScope,
    amount: number,
    sel: Spend.SpendSelection,
    limit?: { readonly maxTotal: number; readonly quoteId: D.QuoteId },
  ): Effect.Effect<Funded, MeltError> =>
    Effect.gen(function* () {
      const spendCtx = Spend.spendCtxOf(deps, w, scope.mint, "melt");
      if (sel.available < amount)
        return yield* new D.InsufficientFunds({
          mint: scope.mint,
          required: D.Amount.make(amount),
          available: D.NonNegativeAmount.make(sel.available),
        });
      let offered = sel.spendable;
      if (limit) {
        const req = Mints.feeInclusiveTotal(w, amount);
        const { send } = yield* Effect.try({
          try: () =>
            w.selectProofsToSend(
              sel.spendable.map(Core.toDomainProof),
              req,
              true,
            ),
          catch: (e) =>
            new D.PaymentFailed({
              mint: scope.mint,
              quoteId: limit.quoteId,
              detail: `the melt inputs could not be priced (${Core.errorMessage(e, "unknown keyset")}); nothing was sent`,
            }),
        });
        const chosen = new Set(send.map((p) => p.secret));
        const picked = sel.spendable.filter((p) => chosen.has(p.secret));
        if (picked.length > 0) {
          const total = req + Mints.inputFeeForProofs(w, send);
          if (total > limit.maxTotal)
            return yield* new D.MaxTotalExceeded({
              mint: scope.mint,
              total: D.Amount.make(total),
              maxTotal: D.Amount.make(limit.maxTotal),
            });
          offered = picked;
        }
      }
      const swapped = yield* Spend.swapProofsForAmount(
        { kv, proofStore, inspector, wallet: w, scope },
        {
          amount: D.Amount.make(amount),
          proofs: offered.map(Core.toDomainProof),
          available: Core.totalAmount(offered),
          includeFees: true,
        },
      );
      const inputs = toDomainProofs(swapped.send);
      if (!inputs || inputs.length === 0)
        return yield* Spend.malformedSwapProofs(scope.mint);
      return { spendCtx, spendable: offered, swapped, inputs };
    });
  const runFunded = (
    w: Mints.LoadedWallet,
    scope: Core.CounterScope,
    target: Target,
    raw: MeltQuoteBolt11Response,
    q: MeltQuote,
    funded: Funded | null,
    env?: {
      readonly proofs: ReadonlyArray<Proof>;
      readonly held: ReadonlyArray<StoredProof>;
      readonly tokenText: D.TokenText;
    },
  ): Effect.Effect<MeltReceipt, MeltError> =>
    Effect.gen(function* () {
      const inputs = [...(env?.proofs ?? []), ...(funded?.inputs ?? [])];
      const inputsTotal = Core.totalAmount(inputs);
      const counter = yield* reserveBlanks(
        scope,
        blankOutputCount(inputsTotal - q.amount),
        Core.readCounter(kv, scope),
        { acquireTimeoutMs: 0 },
      ).pipe(Effect.catchTag("CounterLockTimeout", () => Effect.succeed(null)));
      const p = yield* records.create({
        quoteId: q.quoteId,
        mint: scope.mint,
        unit: Core.sat,
        keysetId: scope.keysetId,
        invoice: target.invoice,
        amount: q.amount,
        feeReserve: q.feeReserve,
        inputsTotal: D.Amount.make(inputsTotal),
        expiresAt: q.expiresAt,
        createdAt: D.UnixSeconds.make(yield* Core.nowSeconds),
        counter,
        envelope: env?.tokenText ?? null,
      });
      if (env) yield* Core.setProofState(deps, env.held, "held", "melt", p.id);
      let swapFee = 0;
      if (funded) {
        const held = Core.toNewProofs(
          funded.swapped.send,
          p.mint,
          Core.sat,
          "held",
          p.id,
        );
        if (!held) return yield* Spend.malformedSwapProofs(p.mint);
        const out = yield* Spend.settleSwap(
          funded.spendCtx,
          funded.spendable,
          funded.swapped,
          "melt-keep",
          [{ proofs: held, reason: "melt" }],
        );
        if (!out) return yield* Spend.malformedSwapProofs(p.mint);
        swapFee =
          Core.totalAmount(out.consumed) -
          Core.totalAmount(funded.inputs) -
          Core.totalAmount(out.freshKeep);
      }
      const receipt = yield* execMelt(w, raw, inputs, p);
      return new MeltReceipt({
        ...receipt,
        swapFee: D.NonNegativeAmount.make(swapFee),
      });
    });
  const resOf = (
    p: Quotes.PendingMelt,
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
  const resumeOne = (
    listed: Quotes.PendingMelt,
  ): Effect.Effect<MeltResumeResult | null> =>
    Effect.gen(function* () {
      const p = yield* records.read(listed.mint, listed.quoteId);
      if (!p) return null;
      const w = yield* instances.get(p.mint, p.unit);
      const st = stateOf(
        yield* checkQ(w, p).pipe(
          Mints.boundedMintCall(
            p.mint,
            TIMEOUT,
            "the mint did not answer in time",
          ),
        ),
      );
      if (st) emit(p, st);
      const settled = yield* Effect.result(
        settleState(w, p, st, true, TIMEOUT),
      );
      if (Result.isSuccess(settled)) return resOf(p, "paid", settled.success);
      if (settled.failure._tag === "PaymentFailed") return resOf(p, "unpaid");
      if (settled.failure._tag === "PaymentPending") return resOf(p, "pending");
      return yield* Effect.fail(settled.failure);
    }).pipe(
      Core.inspectOperation(inspector, "melt.resume", {
        mint: listed.mint,
        quoteId: listed.quoteId,
        operationId: listed.id,
      }),
      Effect.catch(() => Effect.succeed(resOf(listed, "unresolved"))),
      Core.withKeyLease(kv, lockKey(listed), { acquireTimeoutMs: 0 }),
      Effect.catchTag("LeaseLockTimeout", () =>
        Effect.succeed(resOf(listed, "pending")),
      ),
    );
  const resumePending: Effect.Effect<ReadonlyArray<MeltResumeResult>> =
    Effect.gen(function* () {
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
      const late = new Map<StoredOperation, StoredProof[]>();
      for (const p of yield* proofStore.loadUnspent) {
        const m =
          p.state === "held" && p.operationId
            ? closed.get(p.operationId)
            : undefined;
        if (m) late.set(m, [...(late.get(m) ?? []), p]);
      }
      for (const [m, ins] of late)
        yield* Effect.ignore(
          m.status === "paid"
            ? Core.setProofState(deps, ins, "spent", "melt-late-input")
            : returnIns(
                { mint: m.mint, envelope: m.tokenText },
                ins,
                "melt-late-input",
              ),
        );
      return out;
    }).pipe(Core.inspectOperation(inspector, "melt.resumePending", {}));
  return {
    quote: (d: MeltDraft): Effect.Effect<MeltQuote, MeltError> =>
      Effect.flatMap(instances.get(d.mint, Core.sat), (w) =>
        Effect.map(createQuoteAt(w, d), (r) => r.quote),
      ).pipe(Core.inspectOperation(inspector, "melt.quote", { mint: d.mint })),
    cost: (
      q: MeltQuote,
    ): Effect.Effect<MeltCost, D.MintUnreachable | D.MintRejected> =>
      Effect.gen(function* () {
        const w = yield* instances.get(q.mint, Core.sat);
        const avail = yield* Core.availableAt(proofStore, q.mint);
        const invTotal = q.amount + q.feeReserve;
        const maxTotal =
          Mints.feeInclusiveTotal(w, invTotal) +
          Mints.inputFeeForProofs(w, avail.map(Core.toDomainProof));
        return new MeltCost({
          quote: q,
          inputFee: D.NonNegativeAmount.make(maxTotal - invTotal),
          maxTotal: D.Amount.make(maxTotal),
        });
      }).pipe(Core.inspectOperation(inspector, "melt.cost", { mint: q.mint })),
    status: (q: MeltQuote) =>
      Effect.gen(function* () {
        const st = stateOf(
          yield* checkQ(yield* instances.get(q.mint, Core.sat), q),
        );
        if (st) emit(q, st);
        return st;
      }),
    melt: (d: MeltDraft): Effect.Effect<MeltReceipt, MeltError> =>
      Effect.gen(function* () {
        const w = yield* instances.get(d.mint, Core.sat);
        const scope = yield* Mints.scopeOf(d.mint, w);
        const [{ raw, quote: q }, sel] = yield* Effect.all(
          [
            payableQuote(w, d),
            Spend.selectSpendableProofs(
              Spend.spendCtxOf(deps, w, d.mint, "melt"),
            ),
          ],
          { concurrency: 2 },
        );
        const lim =
          d.maxTotal === undefined
            ? undefined
            : { maxTotal: d.maxTotal, quoteId: q.quoteId };
        return yield* Effect.flatMap(
          fundIns(w, scope, q.amount + q.feeReserve, sel, lim),
          (f) => runFunded(w, scope, d, raw, q, f),
        ).pipe(withQuoteLease(d, q));
      }).pipe(Core.inspectOperation(inspector, "melt.melt", { mint: d.mint })),
    meltEnvelope: (
      d: EnvelopeMeltDraft,
    ): Effect.Effect<MeltReceipt, EnvelopeMeltError> =>
      Env.withEnvelopeLease(
        kv,
        d,
      )(
        Effect.gen(function* () {
          const nf = new D.EnvelopeNotFound({ mint: d.mint, key: d.key });
          const env = yield* Env.loadEnvelope(
            deps,
            d.mint,
            Env.firstEnvelopeSecret(bip39Seed, d.key),
          );
          if (!env || env.operation.status !== "pending") return yield* nf;
          const held = Env.heldRowsOf(
            yield* Env.storedRowsOf(proofStore, env),
            env,
          );
          if (held.length !== env.proofs.length) return yield* nf;
          const w = yield* instances.get(d.mint, Core.sat);
          const scope = yield* Mints.scopeOf(d.mint, w);
          const [{ raw, quote: q }, sel] = yield* Effect.all(
            [
              payableQuote(w, d),
              Effect.result(
                Spend.selectSpendableProofs(
                  Spend.spendCtxOf(deps, w, d.mint, "melt"),
                ),
              ),
            ],
            { concurrency: 2 },
          );
          if (q.amount !== env.operation.amount)
            return yield* new D.PaymentFailed({
              mint: d.mint,
              quoteId: q.quoteId,
              detail: "the invoice does not ask for the envelope's amount",
            });
          return yield* Effect.gen(function* () {
            const extra = q.feeReserve + Mints.inputFeeForProofs(w, env.proofs);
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
      ).pipe(
        Core.inspectOperation(inspector, "melt.meltEnvelope", {
          mint: d.mint,
          key: d.key,
        }),
      ),
    resumePending,
  } as const;
});
/** Pays BOLT11 invoices from wallet balance or envelopes with NUT-08 change recovery. */
export class Melt extends Context.Service<Melt>()("linkshu/Melt", {
  make: makeMelt,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(Mints.WalletInstances.layer),
  );
}
