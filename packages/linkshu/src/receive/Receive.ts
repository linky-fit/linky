import * as C from "@cashu/cashu-ts";
import {
  Context,
  Duration,
  Effect,
  Layer,
  Ref,
  Result,
  Schema as S,
} from "effect";
import * as D from "../domain";
import type { InspectorService } from "../inspector/Inspector";
import * as Core from "../internal/core";
import { malformedSwapProofs } from "../internal/spend";
import * as Mints from "../mint/Mints";
import * as P from "../ports";
import * as Codec from "../token/codec";

export class ReceiveDraft extends S.Class<ReceiveDraft>("ReceiveDraft")({
  text: S.NonEmptyString,
  automatic: S.Boolean.pipe(
    S.withDecodingDefaultType(Effect.succeed(false)),
    S.withConstructorDefault(Effect.succeed(false)),
  ),
}) {}
export class ReceiveReceipt extends S.Class<ReceiveReceipt>("ReceiveReceipt")({
  operationId: D.OperationId,
  tokenText: D.TokenText,
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
  amount: D.Amount,
}) {}
export interface ReceiveUnlockOptions {
  readonly unlockingKey?: D.P2pkUnlockingKey | undefined;
}
export const ReceiveError = S.Union([
  D.TokenParseFailed,
  D.TokenLocked,
  D.TokenAlreadyKnown,
  D.AmountConsumedByFee,
  D.TokenAlreadySpent,
  D.MintUnreachable,
  D.ReceiveDeferred,
  D.MintRejected,
  D.CounterLockTimeout,
]);
export type ReceiveError = typeof ReceiveError.Type;
export class DeferredReceiveResult extends S.Class<DeferredReceiveResult>(
  "DeferredReceiveResult",
)({
  operationId: D.OperationId,
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
  amount: D.Amount,
  status: S.Literals(["received", "closed", "failed", "pending"]),
  receipt: S.NullOr(ReceiveReceipt),
}) {}
type Receivable = {
  readonly tokenText: D.TokenText;
  readonly mint: D.MintUrl;
  readonly unit: D.CurrencyUnit;
  readonly memo: string | null;
  readonly amount: D.Amount;
};
export interface ReceiveContext {
  readonly kv: P.KeyValueStoreService;
  readonly proofStore: P.ProofStoreService;
  readonly operationStore: P.OperationStoreService;
  readonly instances: Mints.WalletInstances["Service"];
  readonly inspector: InspectorService;
  readonly unlockingKey?: D.P2pkUnlockingKey | null;
}
type Replaced = {
  readonly operation: P.StoredOperation;
  readonly reason: string;
};
type DeferredOp = P.StoredOperation & { readonly tokenText: D.TokenText };
type Accepted = { readonly tokenText: D.TokenText; readonly amount: D.Amount };
type AcceptFail =
  | D.MintUnreachable
  | D.MintRejected
  | D.TokenAlreadySpent
  | D.CounterLockTimeout;
type Origin =
  | { readonly _tag: "fresh"; readonly automatic: boolean }
  | { readonly _tag: "replaced"; readonly replaced: Replaced }
  | {
      readonly _tag: "deferred";
      readonly deferral: DeferredOp;
      readonly recorded: Ref.Ref<boolean>;
    };
const TIMEOUT = Duration.seconds(15);
const DEF = "deferred-receive";
const encErr = S.encodeSync(S.fromJsonString(ReceiveError));
const isPendDef = (o: P.StoredOperation): o is DeferredOp =>
  o.kind === "deferredReceive" &&
  o.status === "pending" &&
  o.tokenText !== null;
const within = (mint: D.MintUrl, step: string) =>
  Mints.boundedMintCall(mint, TIMEOUT, `${step} did not finish in time`);
const outCount = (p: C.SwapPreview) =>
  (p.keepOutputs?.length ?? 0) + (p.sendOutputs?.length ?? 0);
export const parseReceivable = (
  text: string,
): Effect.Effect<Receivable, D.TokenParseFailed> =>
  Effect.suspend(() => {
    const fail = (
      reason: D.TokenParseFailed["reason"],
      detail: string | null = null,
    ) => new D.TokenParseFailed({ reason, detail });
    if (!text.trim()) return fail("empty");
    const tok = Codec.extractTokenText(text);
    if (!tok) return fail("no-token-found");
    const p = Codec.parseTokenText(tok);
    if (!p) return fail("undecodable");
    if (!p.mint) return fail("undecodable", "token does not state its mint");
    return Effect.succeed({
      tokenText: tok,
      mint: p.mint,
      unit: p.unit ?? Core.sat,
      memo: p.memo,
      amount: p.amount,
    });
  });
// Schnorr commits to x-only coordinate, so either parity signs.
const xOnly = (pk: string) => pk.slice(-64).toLowerCase();
const lockedAgainst = (
  mint: D.MintUrl,
  tok: D.TokenText,
  key: D.P2pkUnlockingKey | null,
) => {
  let secs: ReadonlyArray<string>;
  try {
    secs = C.getTokenMetadata(tok).incompleteProofs.map((p) => p.secret);
  } catch {
    return null;
  }
  const own = key ? xOnly(D.p2pkPubkeyOf(key)) : null;
  const bad = secs
    .map((s): ReadonlyArray<string> => {
      try {
        return C.getSecretKind(s) === "P2PK"
          ? C.getP2PKExpectedWitnessPubkeys(s)
          : [];
      } catch {
        return [];
      }
    })
    .filter((ks) => ks.length > 0 && !ks.some((k) => xOnly(k) === own));
  return bad.length === 0
    ? null
    : new D.TokenLocked({ mint, pubkeys: [...new Set(bad.flat())] });
};
const prepSwap = (
  w: Mints.LoadedWallet,
  mint: D.MintUrl,
  tok: D.TokenText,
  keysetId: D.KeysetId,
  counter: number,
) =>
  Mints.mintCall(mint, () =>
    w.prepareSwapToReceive(
      tok,
      { keysetId },
      { type: "deterministic", counter },
    ),
  );
const swapAtMint = (
  ctx: ReceiveContext,
  w: Mints.LoadedWallet,
  scope: Core.CounterScope,
  tok: D.TokenText,
  onAttempt: (c: number) => Effect.Effect<void>,
): Effect.Effect<ReadonlyArray<C.Proof>, AcceptFail> =>
  Effect.gen(function* () {
    let lastCol: unknown = null;
    for (let i = 0; i < 5; i += 1) {
      const c = yield* Core.readCounter(ctx.kv, scope);
      const pv = yield* prepSwap(w, scope.mint, tok, scope.keysetId, c);
      // Burned before recording so a recorded slot is never reused.
      yield* Core.advanceCounterTo(
        ctx.kv,
        ctx.inspector,
        scope,
        c + outCount(pv),
        "used",
      );
      yield* onAttempt(c);
      const res = yield* Effect.result(
        Core.tryRaw(() => w.completeSwap(pv, ctx.unlockingKey ?? undefined)),
      );
      if (Result.isSuccess(res)) return res.success.keep;
      const raw = res.failure;
      if (Core.isTokenAlreadySpentError(raw))
        return yield* new D.TokenAlreadySpent({ mint: scope.mint });
      if (!Core.isRecoverableOutputCollision(raw))
        return yield* Effect.fail(Mints.classifyMintError(scope.mint, raw));
      lastCol = raw;
      yield* Core.recoverFromCollision(
        {
          kv: ctx.kv,
          inspector: ctx.inspector,
          wallet: w,
          scope,
          fallbackBump: 64,
        },
        c,
        raw,
      );
    }
    return yield* Effect.fail(Mints.classifyMintError(scope.mint, lastCol));
  });
const answeredStates = (
  w: Mints.LoadedWallet,
  mint: D.MintUrl,
  ps: ReadonlyArray<Codec.Proof>,
) =>
  Effect.gen(function* () {
    const st = yield* Core.checkProofStates(w, mint, ps);
    const spent = Core.spentSecrets(ps, st);
    const unspent = new Set(Core.unspentProofs(ps, st).map((p) => p.secret));
    if (spent.size + unspent.size < ps.length)
      return yield* new D.MintUnreachable({
        mint,
        detail: "mint did not report the state of every proof",
      });
    return { spent, unspent };
  });
const keepSigned = (
  ctx: ReceiveContext,
  p: Receivable,
  signed: ReadonlyArray<C.Proof>,
  fresh: ReadonlyArray<C.Proof>,
  reason: string,
): Effect.Effect<Accepted, D.MintRejected> =>
  Effect.gen(function* () {
    const enc = Codec.encodeCashuProofs({ ...p, proofs: signed });
    const rows = Core.toNewProofs(fresh, p.mint, p.unit, "available", null);
    if (!enc || !rows) return yield* malformedSwapProofs(p.mint);
    yield* Core.insertProofs(ctx, rows, reason);
    return { tokenText: enc.tokenText, amount: enc.amount };
  });
const finishFromRestore = (
  ctx: ReceiveContext,
  w: Mints.LoadedWallet,
  p: Receivable,
  tokenSpent: Effect.Effect<boolean, D.MintUnreachable | D.MintRejected>,
  tr: P.StoredOperation | null,
  reason: string,
): Effect.Effect<Accepted | null, D.MintUnreachable | D.MintRejected> =>
  Effect.gen(function* () {
    if (!tr || tr.counter === null || !tr.keysetId || !tr.tokenText)
      return null;
    const { counter, keysetId, mint, tokenText } = tr;
    const restored = yield* Effect.gen(function* () {
      const pv = yield* prepSwap(w, mint, tokenText, keysetId, counter);
      return (yield* Mints.mintCall(mint, () =>
        w.restore(counter, outCount(pv), { keysetId }),
      ).pipe(
        Core.inspectOperationWith(
          ctx.inspector,
          "receive.restoreAttempt",
          { mint, operationId: tr.id, counter },
          ({ proofs }) => ({ proofs: proofs.length }),
        ),
      )).proofs;
    }).pipe(Effect.catchTag("MintRejected", () => Effect.succeed([])));
    if (restored.length === 0 || !(yield* tokenSpent)) return null;
    const unstored = yield* Core.filterUnknown(ctx.proofStore, restored);
    const dec = Codec.toDomainProofs(unstored);
    if (!dec) return yield* malformedSwapProofs(p.mint);
    const { unspent } = yield* answeredStates(w, p.mint, dec);
    return yield* keepSigned(
      ctx,
      p,
      restored,
      unstored.filter((x) => unspent.has(x.secret)),
      reason,
    );
  });
const swapAndKeep = (
  ctx: ReceiveContext,
  w: Mints.LoadedWallet,
  scope: Core.CounterScope,
  p: Receivable,
  tr: P.StoredOperation | null,
  reason: string,
) =>
  Effect.flatMap(
    swapAtMint(ctx, w, scope, p.tokenText, (counter) =>
      tr
        ? Core.patchOperation(
            ctx,
            tr,
            { keysetId: scope.keysetId, counter },
            reason,
          )
        : Effect.void,
    ),
    (sw) => keepSigned(ctx, p, sw, sw, reason),
  );
export const acceptAtMint = (
  ctx: ReceiveContext,
  w: Mints.LoadedWallet,
  p: Receivable,
  reason: string,
): Effect.Effect<Accepted, AcceptFail> =>
  Effect.flatMap(Mints.scopeOf(p.mint, w, p.unit), (scope) =>
    Core.withCounterLock(
      ctx.kv,
      scope,
    )(swapAndKeep(ctx, w, scope, p, null, reason)),
  );
const decAgainst = (w: Mints.LoadedWallet, t: D.TokenText) =>
  Codec.decodeTokenText(
    t,
    w.keyChain.getKeysets().map((k) => k.id),
  ) ?? Codec.decodeTokenText(t);
const decodeInputs = (w: Mints.LoadedWallet, p: Receivable) =>
  Effect.gen(function* () {
    let dec = decAgainst(w, p.tokenText);
    if (!dec) {
      yield* Mints.mintCall(p.mint, () => w.loadMint(true)).pipe(
        within(p.mint, "refreshing the mint's keysets"),
      );
      dec = decAgainst(w, p.tokenText);
    }
    if (!dec)
      return yield* new D.TokenParseFailed({
        reason: "undecodable",
        detail: "token proofs name no keyset of the mint",
      });
    const named = new Set<string>(dec.proofs.map((x) => x.id));
    yield* Mints.mintCall(p.mint, () =>
      Promise.all(
        w.keyChain
          .getKeysets()
          .filter((k) => named.has(k.id))
          .map((k) => w.keyChain.ensureKeysetKeys(k.id)),
      ),
    ).pipe(within(p.mint, "loading the token's keyset keys"));
    return dec;
  });
const isOpen = (o: P.StoredOperation) =>
  o.kind === "send"
    ? o.status === "issued" ||
      o.status === "pending" ||
      o.status === "externalized"
    : o.kind === "receive" && o.status !== "done";
const findReopened = (
  ops: ReadonlyArray<P.StoredOperation>,
  tok: D.TokenText,
  rep: Replaced | null,
) =>
  ops.find((o) =>
    rep === null
      ? o.kind === "receive" && o.tokenText === tok && isOpen(o)
      : o.id === rep.operation.id && isOpen(o),
  );
const findKnown = (
  ops: ReadonlyArray<P.StoredOperation>,
  ps: ReadonlyArray<P.StoredProof>,
  tok: D.TokenText,
  rep: P.StoredOperation | null,
  dec: Codec.DecodedToken | null,
  auto: boolean,
  wallet?: Mints.LoadedWallet,
) => {
  if (auto && !rep) {
    const c = ops.find(
      (o) =>
        o.kind === "deferredReceive" &&
        o.tokenText === tok &&
        o.status !== "pending",
    );
    if (c) return new D.TokenAlreadyKnown({ operationId: c.id });
  }
  const tr = ops.find(
    (o) =>
      (o.kind === "send" || o.kind === "receive") &&
      o.tokenText === tok &&
      o.id !== rep?.id &&
      !(o.kind === "receive" && o.status === "failed"),
  );
  if (tr) {
    if (tr.kind === "receive" && tr.status === "done" && wallet && dec) {
      const ids = new Set(wallet.keyChain.getKeysets().map((k) => k.id));
      if (dec.proofs.every((p) => ids.has(p.id))) {
        const net = tr.amount - Mints.inputFeeForProofs(wallet, dec.proofs);
        if (net > 0)
          return new D.TokenAlreadyKnown({
            operationId: tr.id,
            receivedAmount: D.Amount.make(net),
          });
      }
    }
    return new D.TokenAlreadyKnown({ operationId: tr.id });
  }
  if (!dec) return null;
  const secs = new Set(dec.proofs.map((p) => p.secret));
  const stored = ps.find(
    (p) => secs.has(p.secret) && (!rep || p.operationId !== rep.id),
  );
  return stored
    ? new D.TokenAlreadyKnown({ operationId: stored.operationId })
    : null;
};
const insertNew = (
  ctx: ReceiveContext,
  kind: "receive" | "deferredReceive",
  p: Receivable,
  reason: string,
) =>
  Effect.flatMap(Core.nowSeconds, (now) =>
    Core.insertOperation(
      ctx,
      Core.makeNewOperation({
        kind,
        status: "pending",
        mint: p.mint,
        unit: p.unit,
        amount: p.amount,
        createdAt: D.UnixSeconds.make(now),
        tokenText: p.tokenText,
      }),
      reason,
    ),
  );
const closeDefs = (ctx: ReceiveContext, tok: D.TokenText) =>
  Effect.flatMap(ctx.operationStore.loadAll, (ops) =>
    Effect.forEach(
      ops.filter((o) => isPendDef(o) && o.tokenText === tok),
      (d) => Core.patchOperation(ctx, d, { status: "done" }, DEF),
      { discard: true },
    ),
  );
// Cross-context mint receive lock; acquired before counter lock to survive keyset rotations.
export const withReceiveLock =
  (
    kv: P.KeyValueStoreService,
    { mint, unit }: { readonly mint: D.MintUrl; readonly unit: D.CurrencyUnit },
  ) =>
  <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E | D.CounterLockTimeout, R> =>
    Core.withKeyLease(kv, "linkshu.receiveLock." + encodeURIComponent(mint), {
      acquireTimeoutMs: 30_000,
      pollMs: 500,
    })(effect).pipe(
      Effect.catchTag(
        "LeaseLockTimeout",
        () => new D.CounterLockTimeout({ mint, unit, keysetId: null }),
      ),
    );
const dedup = (
  ctx: ReceiveContext,
  wallet: Mints.LoadedWallet,
  p: Receivable,
  dec: Codec.DecodedToken,
  origin: Origin,
) =>
  Effect.gen(function* () {
    const ops = yield* ctx.operationStore.loadAll;
    const ps = yield* ctx.proofStore.findBySecrets(
      dec.proofs.map((x) => x.secret),
    );
    if (
      origin._tag === "deferred" &&
      !ops.some((o) => o.id === origin.deferral.id && isPendDef(o))
    )
      return yield* new D.TokenAlreadyKnown({
        operationId: origin.deferral.id,
      });
    const rep = origin._tag === "replaced" ? origin.replaced : null;
    const reopened = findReopened(ops, p.tokenText, rep) ?? null;
    if (rep && !reopened)
      return yield* new D.TokenAlreadyKnown({ operationId: rep.operation.id });
    const known = findKnown(
      ops,
      ps,
      p.tokenText,
      reopened,
      dec,
      origin._tag === "fresh" && origin.automatic,
      wallet,
    );
    if (known) return yield* known;
    return { reopened, proofs: ps };
  });
const whenUnusable =
  (ctx: ReceiveContext, p: Receivable, origin: Origin) =>
  (
    err: D.MintUnreachable | D.MintRejected,
  ): Effect.Effect<
    never,
    D.ReceiveDeferred | D.TokenAlreadyKnown | D.MintUnreachable | D.MintRejected
  > => {
    if (
      (err._tag === "MintRejected" && err.keysetOwner !== undefined) ||
      origin._tag === "replaced"
    )
      return Effect.fail(err);
    const defer = (operationId: D.OperationId) =>
      Effect.fail(
        new D.ReceiveDeferred({ mint: p.mint, operationId, amount: p.amount }),
      );
    if (origin._tag === "deferred") return defer(origin.deferral.id);
    return Effect.gen(function* () {
      const ops = yield* ctx.operationStore.loadAll;
      if (findReopened(ops, p.tokenText, null)) return yield* Effect.fail(err);
      const dec = Codec.decodeTokenText(p.tokenText);
      const stored = dec
        ? yield* ctx.proofStore.findBySecrets(dec.proofs.map((x) => x.secret))
        : [];
      const known = findKnown(
        ops,
        stored,
        p.tokenText,
        null,
        dec,
        origin.automatic,
      );
      if (known) return yield* known;
      const def =
        ops.find((o) => isPendDef(o) && o.tokenText === p.tokenText) ??
        (yield* insertNew(ctx, "deferredReceive", p, DEF));
      return yield* defer(def.id);
    });
  };
const acceptLocked = (
  ctx: ReceiveContext,
  w: Mints.LoadedWallet,
  scope: Core.CounterScope,
  p: Receivable,
  dec: Codec.DecodedToken,
  origin: Origin,
  unusable: ReturnType<typeof whenUnusable>,
): Effect.Effect<ReceiveReceipt, ReceiveError> =>
  Effect.gen(function* () {
    const rep = origin._tag === "replaced" ? origin.replaced : null;
    const reason = rep?.reason ?? "receive";
    const mkRec = (op: P.StoredOperation, acc: Accepted) =>
      new ReceiveReceipt({
        operationId: op.id,
        tokenText: acc.tokenText,
        mint: p.mint,
        unit: p.unit,
        amount: acc.amount,
      });
    const patch = (op: P.StoredOperation, pt: P.OperationPatch) =>
      Core.patchOperation(ctx, op, pt, reason);
    yield* dedup(ctx, w, p, dec, origin);
    const fee = Mints.inputFeeForProofs(w, dec.proofs);
    if (p.amount <= fee)
      return yield* new D.AmountConsumedByFee({
        mint: p.mint,
        amount: p.amount,
        fee: D.Amount.make(fee),
      });
    const hasNut07 = Mints.supportsNut(w, 7);
    const states =
      rep?.operation.kind === "send" || !hasNut07
        ? null
        : yield* answeredStates(w, p.mint, dec.proofs).pipe(
            within(p.mint, "the proof state check"),
            Effect.catch(unusable),
          );
    const { reopened, proofs } = yield* dedup(ctx, w, p, dec, origin);
    if (states && states.spent.size > 0) {
      const done = yield* finishFromRestore(
        ctx,
        w,
        p,
        Effect.succeed(states.spent.size === dec.proofs.length),
        reopened,
        reason,
      );
      if (!done || !reopened)
        return yield* new D.TokenAlreadySpent({ mint: p.mint });
      yield* patch(reopened, { status: "done", error: null });
      yield* closeDefs(ctx, p.tokenText);
      return mkRec(reopened, done);
    }
    const tr =
      reopened === null
        ? yield* insertNew(ctx, "receive", p, reason)
        : reopened.kind !== "receive"
          ? reopened
          : yield* Effect.as(
              patch(reopened, { status: "pending", error: null }),
              new P.StoredOperation({
                ...reopened,
                status: "pending",
                error: null,
              }),
            );
    yield* closeDefs(ctx, p.tokenText);
    if (origin._tag === "deferred") yield* Ref.set(origin.recorded, true);
    const swap = swapAndKeep(ctx, w, scope, p, tr, reason);
    const accepted = yield* Effect.result(
      states === null && hasNut07
        ? Effect.flatMap(
            finishFromRestore(
              ctx,
              w,
              p,
              Effect.map(
                answeredStates(w, p.mint, dec.proofs),
                ({ spent }) => spent.size === dec.proofs.length,
              ),
              tr,
              reason,
            ),
            (r) => (r ? Effect.succeed(r) : swap),
          )
        : swap,
    );
    const sendPs = () =>
      proofs.filter(
        (x) =>
          x.operationId === tr.id &&
          (x.state === "handedOut" || x.state === "externalized"),
      );
    if (Result.isFailure(accepted)) {
      const err = accepted.failure;
      if (tr.kind === "receive")
        yield* patch(tr, { status: "failed", error: encErr(err) });
      else if (
        err._tag !== "MintUnreachable" &&
        err._tag !== "CounterLockTimeout"
      ) {
        const claimed = err._tag === "TokenAlreadySpent";
        if (claimed) yield* Core.setProofState(ctx, sendPs(), "spent", reason);
        yield* patch(tr, {
          ...(claimed ? { status: "done" } : {}),
          error: encErr(err),
        });
      }
      return yield* Effect.fail(err);
    }
    if (tr.kind !== "receive")
      yield* Core.setProofState(ctx, sendPs(), "spent", reason);
    yield* patch(tr, {
      status: tr.kind === "receive" ? "done" : "returned",
      error: null,
    });
    return mkRec(tr, accepted.success);
  });
const receiveFrom = (
  ctx: ReceiveContext,
  text: string,
  origin: Origin,
): Effect.Effect<ReceiveReceipt, ReceiveError> =>
  Effect.flatMap(
    parseReceivable(text),
    (p): Effect.Effect<ReceiveReceipt, ReceiveError> => {
      const locked = lockedAgainst(
        p.mint,
        p.tokenText,
        ctx.unlockingKey ?? null,
      );
      if (locked) return Effect.fail(locked);
      const unusable = whenUnusable(ctx, p, origin);
      return Effect.gen(function* () {
        const w = yield* ctx.instances
          .get(p.mint, p.unit)
          .pipe(within(p.mint, "loading the mint"), Effect.catch(unusable));
        const dec = yield* decodeInputs(w, p).pipe(
          Effect.catchTags({
            MintUnreachable: unusable,
            MintRejected: unusable,
          }),
        );
        const scope = yield* Mints.scopeOf(p.mint, w, p.unit).pipe(
          Effect.catch(unusable),
        );
        return yield* Core.withCounterLock(
          ctx.kv,
          scope,
        )(acceptLocked(ctx, w, scope, p, dec, origin, unusable));
      }).pipe(withReceiveLock(ctx.kv, p));
    },
  );
export const receiveReplaced = (
  ctx: ReceiveContext,
  text: string,
  replaced: Replaced,
) => receiveFrom(ctx, text, { _tag: "replaced", replaced });
const defRes = (
  d: DeferredOp,
  status: DeferredReceiveResult["status"],
  receipt: ReceiveReceipt | null = null,
) =>
  new DeferredReceiveResult({
    operationId: d.id,
    mint: d.mint,
    unit: d.unit,
    amount: d.amount,
    status,
    receipt,
  });
const redactDef = (r: DeferredReceiveResult) => ({
  ...r,
  receipt: r.receipt ? Core.redactReceipt(r.receipt) : null,
});
const makeReceive = Effect.gen(function* () {
  const ctx: ReceiveContext = yield* Mints.walletDeps;
  const keyed = (o: ReceiveUnlockOptions): ReceiveContext => ({
    ...ctx,
    unlockingKey: o.unlockingKey ?? null,
  });
  const closeAs = (d: DeferredOp, patch: P.OperationPatch) =>
    Effect.flatMap(ctx.operationStore.loadAll, (ops) => {
      const cur = ops.find((o) => o.id === d.id && isPendDef(o));
      return cur ? Core.patchOperation(ctx, cur, patch, DEF) : Effect.void;
    }).pipe(
      withReceiveLock(ctx.kv, d),
      Effect.as(defRes(d, "closed")),
      Effect.catchTag("CounterLockTimeout", () =>
        Effect.succeed(defRes(d, "pending")),
      ),
    );
  const resumeOne = (kCtx: ReceiveContext, d: DeferredOp) =>
    Effect.gen(function* () {
      const recorded = yield* Ref.make(false);
      const res = yield* Effect.result(
        receiveFrom(kCtx, d.tokenText, {
          _tag: "deferred",
          deferral: d,
          recorded,
        }).pipe(
          Effect.map((r) => defRes(d, "received", r)),
          Effect.catchTag("ReceiveDeferred", () =>
            Effect.succeed(defRes(d, "pending")),
          ),
          Core.inspectOperationWith(
            ctx.inspector,
            "receive.resume",
            { mint: d.mint, operationId: d.id },
            redactDef,
          ),
        ),
      );
      if (Result.isSuccess(res)) return res.success;
      if (yield* Ref.get(recorded)) return defRes(d, "failed");
      const err = res.failure;
      if (err._tag === "TokenAlreadyKnown")
        return yield* closeAs(d, { status: "done" });
      if (
        err._tag === "TokenAlreadySpent" ||
        err._tag === "AmountConsumedByFee" ||
        err._tag === "TokenParseFailed" ||
        (err._tag === "MintRejected" && err.keysetOwner !== undefined)
      )
        return yield* closeAs(d, { status: "failed", error: encErr(err) });
      return defRes(d, "pending");
    });
  return {
    receive: (draft: ReceiveDraft, opts: ReceiveUnlockOptions = {}) =>
      receiveFrom(keyed(opts), draft.text, {
        _tag: "fresh",
        automatic: draft.automatic,
      }).pipe(
        Core.inspectOperationWith(
          ctx.inspector,
          "receive.receive",
          {},
          Core.redactReceipt,
        ),
      ),
    resumeDeferred: (
      opts: ReceiveUnlockOptions = {},
    ): Effect.Effect<ReadonlyArray<DeferredReceiveResult>> =>
      Effect.gen(function* () {
        const kCtx = keyed(opts);
        const defs = (yield* ctx.operationStore.loadAll).filter(isPendDef);
        const down = new Set<D.MintUrl>();
        const out: DeferredReceiveResult[] = [];
        for (const d of defs) {
          const r = down.has(d.mint)
            ? defRes(d, "pending")
            : yield* resumeOne(kCtx, d);
          if (r.status === "pending") down.add(d.mint);
          out.push(r);
        }
        return out;
      }).pipe(
        Core.inspectOperationWith(
          ctx.inspector,
          "receive.resumeDeferred",
          {},
          (rs) => rs.map(redactDef),
        ),
      ),
  } as const;
});
/** Receives Cashu tokens with deterministic re-signing, dedup, and deferred retry. */
export class Receive extends Context.Service<Receive>()("linkshu/Receive", {
  make: makeReceive,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(Mints.WalletInstances.layer),
  );
}
