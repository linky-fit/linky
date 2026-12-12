import { Amount as CashuAmount, OutputData } from "@cashu/cashu-ts";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { Context, Effect, Layer, Order, Result, Schema as S } from "effect";
import * as D from "../domain";
import type { InspectorService } from "../inspector/Inspector";
import * as Core from "../internal/core";
import { fastBlindMessage } from "../internal/fastBlind";
import * as Spend from "../internal/spend";
import * as Mints from "../mint/Mints";
import * as P from "../ports";
import { acceptAtMint } from "../receive/Receive";
import {
  decodeTokenText,
  encodeProofs,
  toDomainProofs,
  type Proof,
} from "../token/codec";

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
// Deterministic envelope derivation (seed + key only; never counter/keyset/amount).
export const ENVELOPE_SLOTS = 64;
const DOMAIN = utf8ToBytes("linkshu/envelope/v1");
const ORDER =
  0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const slotMsg = (label: string, slot: number) => {
  const i = new Uint8Array(4);
  new DataView(i.buffer).setUint32(0, slot);
  return concatBytes(utf8ToBytes(label), i);
};
const slotDeriver = (seed: Uint8Array, key: D.EnvelopeKey) => {
  const root = hmac(sha256, seed, concatBytes(DOMAIN, utf8ToBytes(key)));
  return (slot: number) => ({
    secret: bytesToHex(hmac(sha256, root, slotMsg("secret", slot))),
    r:
      BigInt(`0x${bytesToHex(hmac(sha256, root, slotMsg("r", slot)))}`) % ORDER,
  });
};
const outputOf = (
  slot: { readonly secret: string; readonly r: bigint },
  amount: number,
  ksId: string,
) => {
  const secret = utf8ToBytes(slot.secret);
  const { B_ } = fastBlindMessage(secret, slot.r);
  return new OutputData(
    { amount: CashuAmount.from(amount), B_: B_.toHex(true), id: ksId },
    slot.r,
    secret,
  );
};
export const envelopeOutputs = (
  seed: Uint8Array,
  key: D.EnvelopeKey,
  amount: number,
  ksId: string,
) => {
  const at = slotDeriver(seed, key);
  const denoms: number[] = [];
  for (let d = 1, rest = amount; rest > 0; d *= 2) {
    if (rest % (d * 2) !== 0) {
      denoms.push(d);
      rest -= d;
    }
  }
  return denoms.map((d, i) => outputOf(at(i), d, ksId));
};
export const envelopeProbeOutputs = (
  seed: Uint8Array,
  key: D.EnvelopeKey,
  ksId: string,
) => {
  const at = slotDeriver(seed, key);
  return Array.from({ length: ENVELOPE_SLOTS }, (_, i) =>
    outputOf(at(i), 0, ksId),
  );
};
export const firstEnvelopeSecret = (seed: Uint8Array, key: D.EnvelopeKey) =>
  slotDeriver(seed, key)(0).secret;
type EnvCtx = {
  readonly proofStore: P.ProofStoreService;
  readonly operationStore: P.OperationStoreService;
  readonly inspector: InspectorService;
};
type RefLike = { readonly mint: D.MintUrl; readonly key: D.EnvelopeKey };
type LocalEnv = {
  readonly operation: P.StoredOperation;
  readonly tokenText: D.TokenText;
  readonly proofs: ReadonlyArray<Proof>;
};
export interface MeltOfEnvelope {
  readonly mint: D.MintUrl;
  readonly envelope: D.TokenText | null;
}
export const withEnvelopeLease =
  (kv: P.KeyValueStoreService, ref: RefLike) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Core.withKeyLease(
      kv,
      "linkshu.envelopeLock." +
        [ref.mint, ref.key].map(encodeURIComponent).join("."),
    )(effect).pipe(
      Effect.catchTag(
        "LeaseLockTimeout",
        () => new D.EnvelopeBusy({ mint: ref.mint, key: ref.key }),
      ),
    );
const envOf = (op: P.StoredOperation): LocalEnv | null => {
  if (op.kind !== "envelope" || !op.tokenText) return null;
  const d = decodeTokenText(op.tokenText, op.keysetId ? [op.keysetId] : []);
  return d
    ? { operation: op, tokenText: op.tokenText, proofs: d.proofs }
    : null;
};
const rowsOf = (ps: ReadonlyArray<P.StoredProof>, e: LocalEnv) => {
  const s = new Set(e.proofs.map((p) => p.secret));
  return ps.filter((p) => s.has(p.secret));
};
export const storedRowsOf = (ps: P.ProofStoreService, e: LocalEnv) =>
  ps.findBySecrets(e.proofs.map((p) => p.secret));
export const heldRowsOf = (ps: ReadonlyArray<P.StoredProof>, e: LocalEnv) =>
  rowsOf(ps, e).filter(
    (p) => p.state === "held" && p.operationId === e.operation.id,
  );
const rowState = (s: P.OperationStatus): P.ProofState =>
  s === "pending" ? "held" : s === "issued" ? "handedOut" : "spent";
const reconcileRows = (ctx: EnvCtx, e: LocalEnv, reason: string) =>
  Effect.gen(function* () {
    const stored = yield* storedRowsOf(ctx.proofStore, e);
    const known = Core.storedSecrets(stored);
    yield* Core.bookProofs(
      ctx,
      [
        {
          proofs: Core.domainToNewProofs(
            e.proofs.filter((p) => !known.has(p.secret)),
            e.operation.mint,
            Core.sat,
            rowState(e.operation.status),
            e.operation.id,
          ),
          reason,
        },
      ],
      [
        {
          proofs: stored.filter(
            (p) => p.state === "held" && p.operationId === null,
          ),
          state: "held",
          reason,
          operationId: e.operation.id,
        },
      ],
    );
  });
export const loadEnvelope = (
  ctx: EnvCtx,
  mint: D.MintUrl,
  firstSecret: string,
): Effect.Effect<LocalEnv | null> =>
  Effect.gen(function* () {
    const env =
      (yield* ctx.operationStore.loadAll)
        .filter((o) => o.mint === mint)
        .flatMap((o) => envOf(o) ?? [])
        .find((e) => e.proofs.some((p) => p.secret === firstSecret)) ?? null;
    if (env) yield* reconcileRows(ctx, env, "envelope-reconcile");
    return env;
  });
const probeEnvelope = (w: Mints.LoadedWallet, seed: Uint8Array, ref: RefLike) =>
  Effect.gen(function* () {
    const outs = envelopeProbeOutputs(seed, ref.key, w.keysetId);
    const restored = yield* Mints.mintCall(ref.mint, () =>
      w.mint.restore({ outputs: outs.map((o) => o.blindedMessage) }),
    );
    const sigOf = new Map(
      restored.outputs.map((o, i) => [o.B_, restored.signatures[i]]),
    );
    const signed = yield* Mints.mintCall(ref.mint, async () => {
      const ps = [];
      for (const o of outs) {
        const sig = sigOf.get(o.blindedMessage.B_);
        if (sig)
          ps.push(o.toProof(sig, await w.keyChain.ensureKeysetKeys(sig.id)));
      }
      return ps;
    });
    return (
      toDomainProofs(signed) ??
      (yield* Mints.mintRejected(
        ref.mint,
        "mint returned malformed envelope proofs",
      ))
    );
  });
const bySlot = Order.mapInput(Order.Number, (p: Proof) => p.amount);
const storeEnvelope = (
  ctx: EnvCtx,
  mint: D.MintUrl,
  proofs: ReadonlyArray<Proof>,
  reason: string,
): Effect.Effect<LocalEnv, D.MintRejected> =>
  Effect.gen(function* () {
    const ordered = [...proofs].sort(bySlot);
    const enc = encodeProofs({
      mint,
      unit: Core.sat,
      memo: null,
      proofs: ordered,
    });
    const first = ordered[0];
    if (!enc || !first)
      return yield* Mints.mintRejected(
        mint,
        "envelope proofs could not be encoded",
      );
    const op = yield* Core.insertOperation(
      ctx,
      Core.makeNewOperation({
        kind: "envelope",
        status: "pending",
        mint,
        unit: Core.sat,
        keysetId: first.id,
        amount: enc.amount,
        createdAt: D.UnixSeconds.make(yield* Core.nowSeconds),
        tokenText: enc.tokenText,
      }),
      reason,
    );
    const env = { operation: op, tokenText: enc.tokenText, proofs: ordered };
    yield* reconcileRows(ctx, env, reason);
    return env;
  });
export const envelopeOfMelt = (
  ctx: EnvCtx,
  melt: MeltOfEnvelope,
  ins: ReadonlyArray<P.StoredProof>,
): Effect.Effect<LocalEnv | null, D.MintRejected> =>
  Effect.gen(function* () {
    if (!melt.envelope) return null;
    const stored = (yield* ctx.operationStore.loadAll).find(
      (o) => o.kind === "envelope" && o.tokenText === melt.envelope,
    );
    const local = stored ? envOf(stored) : null;
    if (local) return local;
    const d = decodeTokenText(
      melt.envelope,
      ins.map((p) => p.keysetId),
    );
    return d
      ? yield* storeEnvelope(ctx, melt.mint, d.proofs, "envelope-adopt")
      : yield* Mints.mintRejected(
          melt.mint,
          "the melt's envelope text does not decode",
        );
  });
export const returnToEnvelope = (
  ctx: EnvCtx,
  melt: MeltOfEnvelope,
  ins: ReadonlyArray<P.StoredProof>,
  reason: string,
) =>
  Effect.gen(function* () {
    const env = yield* envelopeOfMelt(ctx, melt, ins);
    if (!env) return ins;
    const rows = rowsOf(ins, env);
    yield* Core.setProofState(ctx, rows, "held", reason, env.operation.id);
    return ins.filter((p) => !rows.includes(p));
  });
export const closeIfSpent = (ctx: EnvCtx, e: LocalEnv, reason: string) =>
  Effect.gen(function* () {
    const { status } = e.operation;
    const rows = yield* storedRowsOf(ctx.proofStore, e);
    if (
      (status === "pending" || status === "issued") &&
      rows.length === e.proofs.length &&
      rows.every((p) => p.state === "spent")
    )
      yield* Core.patchOperation(ctx, e.operation, { status: "done" }, reason);
  });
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
  const deps = yield* Mints.walletDeps;
  const { kv, proofStore, instances, inspector } = deps;
  const { bip39Seed } = yield* P.CashuSeed;
  const findLocal = (ref: RefLike) =>
    loadEnvelope(deps, ref.mint, firstEnvelopeSecret(bip39Seed, ref.key));
  const adoptSigned = (w: Mints.LoadedWallet, ref: RefLike) =>
    Effect.flatMap(probeEnvelope(w, bip39Seed, ref), (s) =>
      s.length === 0
        ? Effect.succeed(null)
        : storeEnvelope(deps, ref.mint, s, "envelope-adopt"),
    );
  const loadOrAdopt = (w: Mints.LoadedWallet, ref: RefLike) =>
    Effect.flatMap(findLocal(ref), (l) =>
      l ? Effect.succeed(l) : adoptSigned(w, ref),
    );
  const opened = (outcome: EnvelopeOpened["outcome"], e: LocalEnv) =>
    new EnvelopeOpened({
      outcome,
      operationId: e.operation.id,
      amount: e.operation.amount,
    });
  const settleSpent = (e: LocalEnv, answers: ReadonlyArray<Core.ProofAnswer>) =>
    Effect.gen(function* () {
      const spent = new Set(
        e.proofs.filter((_, i) => answers[i] === "spent").map((p) => p.secret),
      );
      const rows = (yield* storedRowsOf(proofStore, e)).filter(
        (p) => p.state !== "spent" && spent.has(p.secret),
      );
      yield* Core.setProofState(deps, rows, "spent", "envelope-spent");
      yield* closeIfSpent(deps, e, "envelope-spent");
    });
  const fundEnvelope = (w: Mints.LoadedWallet, d: EnvelopeOpenDraft) =>
    Effect.gen(function* () {
      const scope = yield* Mints.scopeOf(d.mint, w);
      const fee = Mints.inputFeeForAmount(w, d.amount);
      if (d.amount <= fee)
        return yield* new D.AmountConsumedByFee({
          mint: d.mint,
          amount: d.amount,
          fee: D.Amount.make(fee),
        });
      const spendCtx = Spend.spendCtxOf(deps, w, d.mint, "envelope");
      const { spendable, available } =
        yield* Spend.selectSpendableProofs(spendCtx);
      if (available < d.amount)
        return yield* new D.InsufficientFunds({
          mint: d.mint,
          required: d.amount,
          available: D.NonNegativeAmount.make(available),
        });
      const swapped = yield* Spend.swapProofsForAmount(
        { kv, proofStore, inspector, wallet: w, scope },
        {
          amount: d.amount,
          proofs: spendable.map(Core.toDomainProof),
          available,
          fixedSend: {
            outputs: envelopeOutputs(
              bip39Seed,
              d.key,
              d.amount,
              scope.keysetId,
            ),
            alreadySigned: probeEnvelope(w, bip39Seed, d).pipe(
              Effect.map((s) => s.length > 0),
              Effect.orElseSucceed(() => false),
            ),
          },
        },
      );
      const proofs = toDomainProofs(swapped.send);
      if (!proofs) return yield* Spend.malformedSwapProofs(d.mint);
      const env = yield* storeEnvelope(deps, d.mint, proofs, "envelope");
      if (
        !(yield* Spend.settleSwap(
          spendCtx,
          spendable,
          swapped,
          "envelope-change",
        ))
      )
        return yield* Spend.malformedSwapProofs(d.mint);
      return opened("created", env);
    });
  return {
    open: (
      d: EnvelopeOpenDraft,
    ): Effect.Effect<EnvelopeOpened, EnvelopeOpenError> =>
      withEnvelopeLease(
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
      ).pipe(
        Core.inspectOperation(inspector, "envelope.open", {
          mint: d.mint,
          key: d.key,
          amount: d.amount,
        }),
      ),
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
          return yield* Mints.mintRejected(
            ref.mint,
            "mint did not report the state of every envelope proof",
          );
        yield* settleSpent(env, ans);
        return new EnvelopeState({
          status,
          amount: D.NonNegativeAmount.make(env.operation.amount),
          operationId: env.operation.id,
        });
      }).pipe(
        Core.inspectOperation(inspector, "envelope.state", {
          mint: ref.mint,
          key: ref.key,
        }),
      ),
    send: (
      d: EnvelopeSendDraft,
    ): Effect.Effect<EnvelopeToken, EnvelopeSendError> =>
      withEnvelopeLease(
        kv,
        d,
      )(
        Effect.gen(function* () {
          const ref = { mint: d.mint, key: d.key };
          const env = yield* findLocal(ref);
          if (!env) return yield* new D.EnvelopeNotFound(ref);
          const rows = yield* storedRowsOf(proofStore, env);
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
          yield* Core.setProofState(
            deps,
            heldRowsOf(rows, env),
            "handedOut",
            "envelope-send",
          );
          if (op.status !== "issued")
            yield* Core.patchOperation(
              deps,
              op,
              { status: "issued" },
              "envelope-send",
            );
          const withMemo =
            d.memo === undefined
              ? null
              : encodeProofs({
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
      ).pipe(
        Core.inspectOperationWith(
          inspector,
          "envelope.send",
          { mint: d.mint, key: d.key },
          Core.redactReceipt,
        ),
      ),
    release: (
      ref: EnvelopeRef,
    ): Effect.Effect<EnvelopeReleased, EnvelopeReleaseError> =>
      withEnvelopeLease(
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
          const rows = yield* storedRowsOf(proofStore, env);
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
          const enc = encodeProofs({
            mint: ref.mint,
            unit: Core.sat,
            memo: null,
            proofs: unspent,
          });
          if (!enc) return zero;
          const acc = yield* acceptAtMint(
            deps,
            w,
            { ...enc, mint: ref.mint, unit: Core.sat, memo: null },
            "envelope-release",
          );
          const rel = new Set(unspent.map((p) => p.secret));
          yield* Core.setProofState(
            deps,
            (yield* storedRowsOf(proofStore, env)).filter((p) =>
              rel.has(p.secret),
            ),
            "spent",
            "envelope-release",
          );
          yield* Core.patchOperation(
            deps,
            env.operation,
            { status: "returned" },
            "envelope-release",
          );
          return new EnvelopeReleased({
            amount: D.NonNegativeAmount.make(acc.amount),
          });
        }),
      ).pipe(
        Core.inspectOperation(inspector, "envelope.release", {
          mint: ref.mint,
          key: ref.key,
        }),
      ),
  } as const;
});
/** Deterministic keyed envelopes funded once across devices. */
export class Envelope extends Context.Service<Envelope>()("linkshu/Envelope", {
  make: makeEnvelope,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(Mints.WalletInstances.layer),
  );
}
