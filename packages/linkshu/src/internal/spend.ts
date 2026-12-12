import type {
  OutputDataLike,
  OutputType,
  SendResponse,
  SwapPreview,
} from "@cashu/cashu-ts";
import { Effect, Result, Schema } from "effect";
import * as D from "../domain";
import type { InspectorService } from "../inspector/Inspector";
import * as Mints from "../mint/Mints";
import type * as P from "../ports";
import type { Proof } from "../token/codec";
import * as Core from "./core";

export const LOST_SWAP_KEY_PREFIX = "linkshu.lostSwap.";
const BLOCK = 64;
export const malformedSwapProofs = (mint: D.MintUrl) =>
  Mints.mintRejected(mint, "mint returned malformed proofs from the swap");
const SlotRun = Schema.Struct({
  counter: Schema.Finite,
  amounts: Schema.Array(Schema.Finite),
});
type SlotRun = typeof SlotRun.Type;
const SwapAttemptJson = Schema.fromJsonString(
  Schema.Struct({
    inputs: Schema.Array(
      Schema.Struct({ id: D.KeysetId, secret: Schema.NonEmptyString }),
    ),
    outputs: Schema.Array(SlotRun),
  }),
);
const encAttempt = Schema.encodeSync(SwapAttemptJson);
const decAttempt = Schema.decodeUnknownOption(SwapAttemptJson);
const attemptKey = (s: Core.CounterScope) =>
  LOST_SWAP_KEY_PREFIX + Core.scopeSuffix(s);
type SwapCtx = {
  readonly kv: P.KeyValueStoreService;
  readonly proofStore: P.ProofStoreService;
  readonly inspector: InspectorService;
  readonly wallet: Mints.LoadedWallet;
  readonly scope: Core.CounterScope;
};
export interface SpendContext {
  readonly kv: P.KeyValueStoreService;
  readonly proofStore: P.ProofStoreService;
  readonly inspector: InspectorService;
  readonly wallet: Mints.LoadedWallet;
  readonly mint: D.MintUrl;
  readonly unit: D.CurrencyUnit;
  readonly reason: string;
}
export interface SpendSelection {
  readonly spendable: ReadonlyArray<P.StoredProof>;
  readonly available: number;
}
export const spendCtxOf = (
  deps: Pick<SpendContext, "kv" | "proofStore" | "inspector">,
  wallet: Mints.LoadedWallet,
  mint: D.MintUrl,
  reason: string,
): SpendContext => ({
  kv: deps.kv,
  proofStore: deps.proofStore,
  inspector: deps.inspector,
  wallet,
  mint,
  unit: Core.sat,
  reason,
});
const slotRun = (
  counter: number,
  os: ReadonlyArray<OutputDataLike> = [],
): SlotRun => ({
  counter,
  amounts: os.map((o) => o.blindedMessage.amount.toNumber()),
});
const sortedAmts = (ns: ReadonlyArray<number>) =>
  [...ns].sort((a, b) => a - b).join(",");
const restoreOutputs = (ctx: SwapCtx, outputs: ReadonlyArray<SlotRun>) =>
  Effect.gen(function* () {
    const { mint, keysetId } = ctx.scope;
    const restored: Proof[] = [];
    for (const run of outputs) {
      const { proofs: dec } = yield* Core.restoreRange(
        ctx.wallet,
        mint,
        run.counter,
        run.amounts.length,
        keysetId,
        "mint returned malformed proofs from the restore",
      );
      if (sortedAmts(dec.map((p) => p.amount)) !== sortedAmts(run.amounts))
        return [];
      restored.push(...dec);
    }
    return restored;
  });
// Caller must hold counter lock. Returns false if inputs are still pending/unknown.
const reclaimLostSwap = (
  ctx: SwapCtx,
): Effect.Effect<boolean, D.MintUnreachable> =>
  Effect.gen(function* () {
    const { mint, unit } = ctx.scope;
    const key = attemptKey(ctx.scope);
    const raw = yield* ctx.kv.get(key);
    if (raw === null) return true;
    const dec = decAttempt(raw);
    if (dec._tag === "None") {
      yield* ctx.kv.remove(key);
      return true;
    }
    const { inputs, outputs } = dec.value;
    const st = yield* Core.checkProofStates(ctx.wallet, mint, inputs);
    const ans = inputs.map((_, i) => Core.answerAt(st, i));
    if (ans.some((a) => a === "pending" || a === "unknown")) return false;
    if (ans.length === 0 || ans.includes("unspent")) {
      yield* ctx.kv.remove(key);
      return true;
    }
    const owned = yield* restoreOutputs(ctx, outputs).pipe(
      Effect.catchTag("MintRejected", () => Effect.succeed([])),
    );
    const unspent = yield* Core.unspentFromRestore(
      ctx.proofStore,
      ctx.wallet,
      mint,
      owned,
    );
    const spentIns = (yield* ctx.proofStore.findBySecrets(
      inputs.map((i) => i.secret),
    )).filter((p) => p.state === "available");
    yield* Core.bookProofs(
      ctx,
      [
        {
          proofs: Core.domainToNewProofs(
            unspent,
            mint,
            unit,
            "available",
            null,
          ),
          reason: "swap-reclaim",
        },
      ],
      [
        {
          proofs: spentIns,
          state: "spent",
          reason: "swap-reclaim",
          operationId: null,
        },
      ],
    );
    yield* Core.advanceCounterTo(
      ctx.kv,
      ctx.inspector,
      ctx.scope,
      Math.max(0, ...outputs.map((r) => r.counter + r.amounts.length)),
      "restore",
    );
    yield* ctx.kv.remove(key);
    return true;
  }).pipe(Effect.catchTag("MintRejected", () => Effect.succeed(false)));
export const selectSpendableProofs = (
  ctx: SpendContext,
): Effect.Effect<
  SpendSelection,
  D.MintUnreachable | D.MintRejected | D.CounterLockTimeout
> =>
  Effect.gen(function* () {
    const scope = yield* Mints.scopeOf(ctx.mint, ctx.wallet, ctx.unit);
    if ((yield* ctx.kv.get(attemptKey(scope))) !== null)
      yield* Core.withCounterLock(
        ctx.kv,
        scope,
      )(reclaimLostSwap({ ...ctx, scope }));
    const cands = Core.proofsAt(
      yield* ctx.proofStore.loadUnspent,
      ctx.mint,
      ctx.unit,
    ).filter((p) => p.state === "available");
    const dom = cands.map(Core.toDomainProof);
    const st = yield* Core.checkProofStates(ctx.wallet, ctx.mint, dom);
    const spent = Core.spentSecrets(dom, st);
    const unspent = new Set(Core.unspentProofs(dom, st).map((p) => p.secret));
    yield* Core.setProofState(
      ctx,
      cands.filter((p) => spent.has(p.secret)),
      "spent",
      ctx.reason,
      null,
    );
    const spendable = cands.filter((p) => unspent.has(p.secret));
    return { spendable, available: Core.totalAmount(spendable) };
  });
type SwapReq = {
  readonly amount: D.Amount;
  readonly proofs: ReadonlyArray<Proof>;
  readonly available: number;
  readonly includeFees?: boolean;
  readonly fixedSend?: {
    readonly outputs: ReadonlyArray<OutputDataLike>;
    readonly alreadySigned: Effect.Effect<boolean>;
  };
  readonly lockSendTo?: D.P2pkPubkey;
};
const sendOut = (req: SwapReq, c: number): OutputType =>
  req.fixedSend
    ? { type: "custom", data: [...req.fixedSend.outputs] }
    : req.lockSendTo
      ? { type: "p2pk", options: { pubkey: req.lockSendTo } }
      : { type: "deterministic", counter: c };
export const swapProofsForAmount = (
  ctx: SwapCtx,
  req: SwapReq,
): Effect.Effect<
  SendResponse,
  | D.InsufficientFunds
  | D.MintUnreachable
  | D.MintRejected
  | D.CounterLockTimeout
> =>
  Core.withCounterLock(
    ctx.kv,
    ctx.scope,
  )(
    Effect.gen(function* () {
      const offered = new Set(req.proofs.map((p) => p.secret));
      let guarded = yield* reclaimLostSwap(ctx);
      let c = yield* Core.readCounter(ctx.kv, ctx.scope);
      let lastCol: unknown = null;
      const recAttempt = (p: SwapPreview, sc: number | null, kc: number) => {
        const used = new Set(p.inputs.map((i) => i.secret));
        const runs = [
          ...(sc === null ? [] : [slotRun(sc, p.sendOutputs)]),
          slotRun(kc, p.keepOutputs),
        ];
        return ctx.kv.set(
          attemptKey(ctx.scope),
          encAttempt({
            inputs: req.proofs
              .filter((x) => used.has(x.secret))
              .map(({ id, secret }) => ({ id, secret })),
            outputs: runs.filter((r) => r.amounts.length > 0),
          }),
        );
      };
      for (let i = 0; i < 5; i += 1) {
        const send = sendOut(req, c);
        const sc = send.type === "deterministic" ? c : null;
        const kc = sc === null ? c : c + BLOCK;
        const res = yield* Effect.result(
          Core.tryRaw(() =>
            ctx.wallet.prepareSwapToSend(
              req.amount,
              [...req.proofs],
              req.includeFees ? { includeFees: true } : undefined,
              { send, keep: { type: "deterministic", counter: kc } },
            ),
          ).pipe(
            Effect.tap((p) => (guarded ? recAttempt(p, sc, kc) : Effect.void)),
            Effect.flatMap((p) =>
              Core.tryRaw(() => ctx.wallet.completeSwap(p)),
            ),
          ),
        );
        if (Result.isSuccess(res)) {
          const sw = res.success;
          yield* Core.advanceCounterTo(
            ctx.kv,
            ctx.inspector,
            ctx.scope,
            kc + sw.keep.filter((p) => !offered.has(p.secret)).length,
            "used",
          );
          if (guarded) yield* ctx.kv.remove(attemptKey(ctx.scope));
          return sw;
        }
        const raw = res.failure;
        const fail = Mints.classifyMintError(ctx.scope.mint, raw);
        if (guarded && fail._tag === "MintRejected" && fail.code !== null)
          guarded = yield* reclaimLostSwap(ctx).pipe(
            Effect.orElseSucceed(() => false),
          );
        if (Core.isInsufficientBalanceError(raw))
          return yield* new D.InsufficientFunds({
            mint: ctx.scope.mint,
            required: req.amount,
            available: D.NonNegativeAmount.make(req.available),
          });
        if (
          !Core.isRecoverableOutputCollision(raw) ||
          (req.fixedSend && (yield* req.fixedSend.alreadySigned))
        )
          return yield* Effect.fail(fail);
        lastCol = raw;
        c = yield* Core.recoverFromCollision(
          { ...ctx, fallbackBump: BLOCK * 2 },
          c,
          raw,
        );
      }
      return yield* Effect.fail(
        Mints.classifyMintError(ctx.scope.mint, lastCol),
      );
    }),
  );
export const settleSwap = (
  ctx: SpendContext,
  offered: ReadonlyArray<P.StoredProof>,
  swapped: SendResponse,
  reason: string,
  alongside: ReadonlyArray<Core.ProofInsert> = [],
) =>
  Effect.gen(function* () {
    const offSec = new Set(offered.map((p) => p.secret));
    const keepSec = new Set(swapped.keep.map((p) => p.secret));
    const fresh = Core.toNewProofs(
      swapped.keep.filter((p) => !offSec.has(p.secret)),
      ctx.mint,
      ctx.unit,
      "available",
      null,
    );
    if (!fresh) {
      yield* Core.bookProofs(ctx, alongside);
      return null;
    }
    const consumed = offered.filter((p) => !keepSec.has(p.secret));
    const booked = yield* Core.bookProofs(
      ctx,
      [...alongside, { proofs: fresh, reason }],
      [{ proofs: consumed, state: "spent", reason, operationId: null }],
    );
    return {
      freshKeep: booked.at(-1) ?? [],
      consumed,
      keepAmount: swapped.keep.reduce((s, p) => s + p.amount.toNumber(), 0),
    };
  });
