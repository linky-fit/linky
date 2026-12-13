import { Context, Effect, Layer, Result, Schema as S } from "effect";
import * as D from "./domain";
import * as Core from "./internal/core";
import * as Flows from "./internal/flows";

export class EnvelopeRef extends S.Class<EnvelopeRef>("EnvelopeRef")({
  mint: D.MintUrl,
  key: D.EnvelopeKey,
}) {}
export class EnvelopeSendDraft extends S.Class<EnvelopeSendDraft>(
  "EnvelopeSendDraft",
)({
  mint: D.MintUrl,
  key: D.EnvelopeKey,
  memo: S.optional(S.NonEmptyString),
}) {}
export class EnvelopeOpenDraft extends S.Class<EnvelopeOpenDraft>(
  "EnvelopeOpenDraft",
)({ mint: D.MintUrl, key: D.EnvelopeKey, amount: D.Amount }) {}
export class EnvelopeOpened extends S.Class<EnvelopeOpened>("EnvelopeOpened")({
  outcome: S.Literals(["created", "adopted"]),
  operationId: D.OperationId,
  amount: D.Amount,
}) {}
export const EnvelopeStatus = S.Literals([
  "absent",
  "unspent",
  "pending",
  "spent",
  "mixed",
]);
export type EnvelopeStatus = typeof EnvelopeStatus.Type;
export class EnvelopeState extends S.Class<EnvelopeState>("EnvelopeState")({
  status: EnvelopeStatus,
  amount: D.NonNegativeAmount,
  operationId: S.NullOr(D.OperationId),
}) {}
export class EnvelopeToken extends S.Class<EnvelopeToken>("EnvelopeToken")({
  operationId: D.OperationId,
  tokenText: D.TokenText,
  amount: D.Amount,
}) {}
export class EnvelopeReleased extends S.Class<EnvelopeReleased>(
  "EnvelopeReleased",
)({ amount: D.NonNegativeAmount }) {}
export const EnvelopeOpenError = S.Union([
  D.InsufficientFunds,
  D.AmountConsumedByFee,
  D.MintUnreachable,
  D.MintRejected,
  D.CounterLockTimeout,
  D.EnvelopeBusy,
]);
export type EnvelopeOpenError = typeof EnvelopeOpenError.Type;
export const EnvelopeSendError = S.Union([D.EnvelopeNotFound, D.EnvelopeBusy]);
export type EnvelopeSendError = typeof EnvelopeSendError.Type;
export const EnvelopeStateError = S.Union([D.MintUnreachable, D.MintRejected]);
export type EnvelopeStateError = typeof EnvelopeStateError.Type;
export const EnvelopeReleaseError = S.Union([
  D.MintUnreachable,
  D.MintRejected,
  D.TokenAlreadySpent,
  D.CounterLockTimeout,
  D.EnvelopeBusy,
]);
export type EnvelopeReleaseError = typeof EnvelopeReleaseError.Type;
const statusOf = (
  as: ReadonlyArray<Core.ProofAnswer>,
): EnvelopeStatus | null =>
  as.includes("unknown")
    ? null
    : as.every((a) => a === "unspent")
      ? "unspent"
      : as.includes("pending")
        ? "pending"
        : as.every((a) => a === "spent")
          ? "spent"
          : "mixed";
const makeEnvelope = Effect.gen(function* () {
  const deps = yield* Core.walletDeps;
  const { kv, proofStore, instances } = deps;
  const { ins, setState, patchOp } = Core.makeTools(deps, "envelope");
  const { bip39Seed } = yield* D.CashuSeed;
  const findLocal = (ref: {
    readonly mint: D.MintUrl;
    readonly key: D.EnvelopeKey;
  }) =>
    Flows.loadEnvelope(
      deps,
      ref.mint,
      Flows.firstEnvelopeSecret(bip39Seed, ref.key),
    );
  const adoptSigned = (
    w: Core.LoadedWallet,
    ref: { readonly mint: D.MintUrl; readonly key: D.EnvelopeKey },
  ) =>
    Effect.flatMap(Flows.probeEnvelope(w, bip39Seed, ref), (s) =>
      s.length === 0
        ? Effect.succeed(null)
        : Flows.storeEnvelope(deps, ref.mint, s, "envelope-adopt"),
    );
  const loadOrAdopt = (w: Core.LoadedWallet, ref: EnvelopeRef) =>
    Effect.flatMap(findLocal(ref), (l) =>
      l ? Effect.succeed(l) : adoptSigned(w, ref),
    );
  const opened = (outcome: EnvelopeOpened["outcome"], e: Flows.LocalEnv) =>
    new EnvelopeOpened({
      outcome,
      operationId: e.operation.id,
      amount: e.operation.amount,
    });
  const settleSpent = (
    e: Flows.LocalEnv,
    ans: ReadonlyArray<Core.ProofAnswer>,
  ) =>
    Effect.gen(function* () {
      const spent = new Set(
        e.proofs.filter((_, i) => ans[i] === "spent").map((p) => p.secret),
      );
      const rows = (yield* Flows.storedRowsOf(proofStore, e)).filter(
        (p) => p.state !== "spent" && spent.has(p.secret),
      );
      yield* setState(rows, "spent", "envelope-spent");
      yield* Flows.closeIfSpent(deps, e, "envelope-spent");
    });
  const fundEnvelope = (w: Core.LoadedWallet, d: EnvelopeOpenDraft) =>
    Effect.gen(function* () {
      const scope = yield* Core.scopeOf(d.mint, w);
      const fee = Core.inputFeeForAmount(w, d.amount);
      if (d.amount <= fee)
        return yield* Core.consumedByFee(d.mint, d.amount, fee);
      const spendCtx = Flows.spendCtxOf(deps, w, d.mint, "envelope");
      const { spendable, available } =
        yield* Flows.selectSpendableProofs(spendCtx);
      if (available < d.amount)
        return yield* Core.shortFunds(d.mint, d.amount, available);
      const swapped = yield* Flows.swapProofsForAmount(
        { ...deps, wallet: w, scope },
        {
          amount: d.amount,
          proofs: spendable.map(Core.toDomainProof),
          available,
          fixedSend: {
            outputs: Flows.envelopeOutputs(
              bip39Seed,
              d.key,
              d.amount,
              scope.keysetId,
            ),
            alreadySigned: Flows.probeEnvelope(w, bip39Seed, d).pipe(
              Effect.map((s) => s.length > 0),
              Effect.orElseSucceed(() => false),
            ),
          },
        },
      );
      const proofs = Core.toDomainProofs(swapped.send);
      if (!proofs) return yield* Flows.malformedSwapProofs(d.mint);
      const env = yield* Flows.storeEnvelope(deps, d.mint, proofs, "envelope");
      if (
        !(yield* Flows.settleSwap(
          spendCtx,
          spendable,
          swapped,
          "envelope-change",
        ))
      )
        return yield* Flows.malformedSwapProofs(d.mint);
      return opened("created", env);
    });
  return {
    open: (
      d: EnvelopeOpenDraft,
    ): Effect.Effect<EnvelopeOpened, EnvelopeOpenError> =>
      Flows.withEnvelopeLease(
        kv,
        d,
      )(
        Effect.gen(function* () {
          const local = yield* findLocal(d);
          if (local) return opened("adopted", local);
          const w = yield* instances.get(d.mint, Core.sat);
          const signed = yield* adoptSigned(w, d);
          if (signed) return opened("adopted", signed);
          const funded = yield* Effect.result(fundEnvelope(w, d));
          if (Result.isSuccess(funded)) return funded.success;
          const raced = yield* Effect.orElseSucceed(
            adoptSigned(w, d),
            () => null,
          );
          return raced
            ? opened("adopted", raced)
            : yield* Effect.fail(funded.failure);
        }),
      ).pipe(ins("open", { mint: d.mint, key: d.key, amount: d.amount })),
    state: (
      ref: EnvelopeRef,
    ): Effect.Effect<EnvelopeState, EnvelopeStateError> =>
      Effect.gen(function* () {
        const w = yield* instances.get(ref.mint, Core.sat);
        const env = yield* loadOrAdopt(w, ref);
        if (!env)
          return new EnvelopeState({
            status: "absent",
            amount: D.NonNegativeAmount.make(0),
            operationId: null,
          });
        const st = yield* Core.checkProofStates(w, ref.mint, env.proofs);
        const ans = env.proofs.map((_, i) => Core.answerAt(st, i));
        const status = statusOf(ans);
        if (!status)
          return yield* Core.mintRejected(
            ref.mint,
            "mint did not report the state of every envelope proof",
          );
        yield* settleSpent(env, ans);
        return new EnvelopeState({
          status,
          amount: D.NonNegativeAmount.make(env.operation.amount),
          operationId: env.operation.id,
        });
      }).pipe(ins("state", { mint: ref.mint, key: ref.key })),
    send: (
      d: EnvelopeSendDraft,
    ): Effect.Effect<EnvelopeToken, EnvelopeSendError> =>
      Flows.withEnvelopeLease(
        kv,
        d,
      )(
        Effect.gen(function* () {
          const ref = { mint: d.mint, key: d.key };
          const env = yield* findLocal(ref);
          if (!env) return yield* new D.EnvelopeNotFound(ref);
          const rows = yield* Flows.storedRowsOf(proofStore, env);
          const ok =
            env.operation.status === "issued" ||
            (env.operation.status === "pending" &&
              rows.every(
                (p) =>
                  p.state === "handedOut" ||
                  (p.state === "held" && p.operationId === env.operation.id),
              ));
          if (!ok) return yield* new D.EnvelopeNotFound(ref);
          const { operation: op } = env;
          yield* setState(
            Flows.heldRowsOf(rows, env),
            "handedOut",
            "envelope-send",
          );
          if (op.status !== "issued")
            yield* patchOp(op, { status: "issued" }, "envelope-send");
          const withMemo =
            d.memo === undefined
              ? null
              : Core.encodeProofs({
                  mint: d.mint,
                  unit: Core.sat,
                  memo: d.memo,
                  proofs: env.proofs,
                });
          return new EnvelopeToken({
            operationId: op.id,
            tokenText: withMemo?.tokenText ?? env.tokenText,
            amount: op.amount,
          });
        }),
      ).pipe(ins("send", { mint: d.mint, key: d.key }, Core.redactReceipt)),
    release: (
      ref: EnvelopeRef,
    ): Effect.Effect<EnvelopeReleased, EnvelopeReleaseError> =>
      Flows.withEnvelopeLease(
        kv,
        ref,
      )(
        Effect.gen(function* () {
          const zero = new EnvelopeReleased({
            amount: D.NonNegativeAmount.make(0),
          });
          const w = yield* instances.get(ref.mint, Core.sat);
          const env = yield* loadOrAdopt(w, ref);
          if (!env) return zero;
          const rows = yield* Flows.storedRowsOf(proofStore, env);
          if (
            env.operation.status === "issued" ||
            rows.some((p) => p.state === "handedOut")
          )
            return zero;
          const st = yield* Core.checkProofStates(w, ref.mint, env.proofs);
          const ans = env.proofs.map((_, i) => Core.answerAt(st, i));
          if (ans.includes("pending")) return yield* new D.EnvelopeBusy(ref);
          yield* settleSpent(env, ans);
          const unspent = Core.unspentProofs(env.proofs, st);
          const enc = Core.encodeProofs({
            mint: ref.mint,
            unit: Core.sat,
            memo: null,
            proofs: unspent,
          });
          if (!enc) return zero;
          const acc = yield* Flows.acceptAtMint(
            deps,
            w,
            { ...enc, mint: ref.mint, unit: Core.sat, memo: null },
            "envelope-release",
          );
          const rel = new Set(unspent.map((p) => p.secret));
          yield* setState(
            (yield* Flows.storedRowsOf(proofStore, env)).filter((p) =>
              rel.has(p.secret),
            ),
            "spent",
            "envelope-release",
          );
          yield* patchOp(
            env.operation,
            { status: "returned" },
            "envelope-release",
          );
          return new EnvelopeReleased({
            amount: D.NonNegativeAmount.make(acc.amount),
          });
        }),
      ).pipe(ins("release", { mint: ref.mint, key: ref.key })),
  } as const;
});
/** Deterministic keyed envelopes funded once across devices. */
export class Envelope extends Context.Service<Envelope>()("linkshu/Envelope", {
  make: makeEnvelope,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(Core.WalletInstances.layer),
  );
}
