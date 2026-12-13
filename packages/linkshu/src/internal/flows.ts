import * as C from "@cashu/cashu-ts";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import {
  Duration,
  Effect,
  Option,
  Order,
  Ref,
  Result,
  Schedule,
  Schema as S,
  Semaphore,
} from "effect";
import * as Codec from "../codec";
import * as D from "../domain";
import * as Core from "./core";

const { gen, fail, succeed, flatMap, map, sync, result } = Effect;
const {
  amt,
  nonNeg,
  sat,
  mintRejected,
  mintCall,
  tryRaw,
  bookProofs,
  setProofState,
  insertProofs,
  createOp,
  patchOperation,
  insertOperation,
  withCounterLock,
  advanceCounterTo,
  readCounter,
  recoverFromCollision,
  checkProofStates,
  spentSecrets,
  unspentProofs,
  answerAt,
  totalAmount,
  toDomainProof,
  toDomainProofs,
  toNewProofs,
  domainToNewProofs,
  filterUnknown,
  restoreRange,
  unspentFromRestore,
  scopeOf,
  classifyMintError,
  isRecoverableOutputCollision,
  encodeProofs,
  encodeCashuProofs,
  handedOutOf,
  makeNewOperation,
  inspectOp,
  tryOr,
} = Core;

// --- Spend: NUT-07 selection, lost-swap recovery, deterministic swap & settle ---
export const LOST_SWAP_KEY_PREFIX = "linkshu.lostSwap.";
const BLOCK = 64;
export const malformedSwapProofs = (mint: D.MintUrl) =>
  mintRejected(mint, "mint returned malformed proofs from the swap");
const SlotRun = S.Struct({ counter: S.Finite, amounts: S.Array(S.Finite) });
type SlotRun = typeof SlotRun.Type;
const SwapAttemptJson = S.fromJsonString(
  S.Struct({
    inputs: S.Array(S.Struct({ id: D.KeysetId, secret: S.NonEmptyString })),
    outputs: S.Array(SlotRun),
  }),
);
const encAttempt = S.encodeSync(SwapAttemptJson);
const decAttempt = S.decodeUnknownOption(SwapAttemptJson);
const attemptKey = (s: Core.CounterScope) =>
  LOST_SWAP_KEY_PREFIX + Core.scopeSuffix(s);
type ProofStoreDeps = Pick<Core.WalletDeps, "kv" | "proofStore" | "inspector">;
type SwapCtx = ProofStoreDeps & {
  readonly wallet: Core.LoadedWallet;
  readonly scope: Core.CounterScope;
};
export type SpendContext = ProofStoreDeps & {
  readonly wallet: Core.LoadedWallet;
  readonly mint: D.MintUrl;
  readonly unit: D.CurrencyUnit;
  readonly reason: string;
};
export interface SpendSelection {
  readonly spendable: ReadonlyArray<D.StoredProof>;
  readonly available: number;
}
export const spendCtxOf = (
  deps: ProofStoreDeps,
  wallet: Core.LoadedWallet,
  mint: D.MintUrl,
  reason: string,
): SpendContext => ({ ...deps, wallet, mint, unit: sat, reason });
const sortedAmts = (ns: ReadonlyArray<number>) =>
  [...ns].sort((a, b) => a - b).join(",");
const restoreOutputs = (ctx: SwapCtx, outputs: ReadonlyArray<SlotRun>) =>
  gen(function* () {
    const { mint, keysetId } = ctx.scope;
    const out: Codec.Proof[] = [];
    for (const r of outputs) {
      const { proofs: dec } = yield* restoreRange(
        ctx.wallet,
        mint,
        r.counter,
        r.amounts.length,
        keysetId,
        "mint returned malformed proofs from the restore",
      );
      if (sortedAmts(dec.map((p) => p.amount)) !== sortedAmts(r.amounts))
        return [];
      out.push(...dec);
    }
    return out;
  });
// Caller must hold counter lock. Returns false if inputs are still pending/unknown.
const reclaimLostSwap = (
  ctx: SwapCtx,
): Effect.Effect<boolean, D.MintUnreachable> =>
  gen(function* () {
    const { mint, unit } = ctx.scope;
    const key = attemptKey(ctx.scope);
    const raw = yield* ctx.kv.get(key);
    if (raw === null) return true;
    const dec = decAttempt(raw);
    if (dec._tag === "None") return yield* Effect.as(ctx.kv.remove(key), true);
    const { inputs, outputs } = dec.value;
    const st = yield* checkProofStates(ctx.wallet, mint, inputs);
    const ans = inputs.map((_, i) => answerAt(st, i));
    if (ans.some((a) => a === "pending" || a === "unknown")) return false;
    if (ans.length === 0 || ans.includes("unspent"))
      return yield* Effect.as(ctx.kv.remove(key), true);
    const owned = yield* restoreOutputs(ctx, outputs).pipe(
      Effect.catchTag("MintRejected", () => succeed([])),
    );
    const unspent = yield* unspentFromRestore(
      ctx.proofStore,
      ctx.wallet,
      mint,
      owned,
    );
    const spentIns = (yield* ctx.proofStore.findBySecrets(
      inputs.map((i) => i.secret),
    )).filter((p) => p.state === "available");
    const fresh = domainToNewProofs(unspent, mint, unit, "available", null);
    const r = "swap-reclaim";
    yield* bookProofs(
      ctx,
      [{ proofs: fresh, reason: r }],
      [{ proofs: spentIns, state: "spent", reason: r, operationId: null }],
    );
    const maxSlot = Math.max(
      0,
      ...outputs.map((x) => x.counter + x.amounts.length),
    );
    yield* advanceCounterTo(
      ctx.kv,
      ctx.inspector,
      ctx.scope,
      maxSlot,
      "restore",
    );
    yield* ctx.kv.remove(key);
    return true;
  }).pipe(Effect.catchTag("MintRejected", () => succeed(false)));
export const selectSpendableProofs = (
  ctx: SpendContext,
): Effect.Effect<
  SpendSelection,
  D.MintUnreachable | D.MintRejected | D.CounterLockTimeout
> =>
  gen(function* () {
    const scope = yield* scopeOf(ctx.mint, ctx.wallet, ctx.unit);
    if ((yield* ctx.kv.get(attemptKey(scope))) !== null)
      yield* withCounterLock(ctx.kv, scope)(reclaimLostSwap({ ...ctx, scope }));
    const cands = yield* Core.availableAt(ctx.proofStore, ctx.mint, ctx.unit);
    const dom = cands.map(toDomainProof);
    const st = yield* checkProofStates(ctx.wallet, ctx.mint, dom);
    const spent = spentSecrets(dom, st);
    const unspent = new Set(unspentProofs(dom, st).map((p) => p.secret));
    const spentRows = cands.filter((p) => spent.has(p.secret));
    yield* setProofState(ctx, spentRows, "spent", ctx.reason, null);
    const spendable = cands.filter((p) => unspent.has(p.secret));
    return { spendable, available: totalAmount(spendable) };
  });
type SwapReq = {
  readonly amount: D.Amount;
  readonly proofs: ReadonlyArray<Codec.Proof>;
  readonly available: number;
  readonly includeFees?: boolean;
  readonly fixedSend?: {
    readonly outputs: ReadonlyArray<C.OutputDataLike>;
    readonly alreadySigned: Effect.Effect<boolean>;
  };
  readonly lockSendTo?: D.P2pkPubkey;
};
const runOf = (counter: number, os: ReadonlyArray<C.OutputDataLike> = []) => ({
  counter,
  amounts: os.map((o) => o.blindedMessage.amount.toNumber()),
});
const recordSwapAttempt = (
  ctx: SwapCtx,
  proofs: ReadonlyArray<Codec.Proof>,
  p: C.SwapPreview,
  sc: number | null,
  kc: number,
) => {
  const used = new Set(p.inputs.map((i) => i.secret));
  const runs = [
    ...(sc === null ? [] : [runOf(sc, p.sendOutputs)]),
    runOf(kc, p.keepOutputs),
  ].filter((r) => r.amounts.length > 0);
  const inputs = proofs
    .filter((x) => used.has(x.secret))
    .map(({ id, secret }) => ({ id, secret }));
  return ctx.kv.set(
    attemptKey(ctx.scope),
    encAttempt({ inputs, outputs: runs }),
  );
};
const swapLocked = (ctx: SwapCtx, req: SwapReq) =>
  gen(function* () {
    const { mint } = ctx.scope;
    const offered = new Set(req.proofs.map((p) => p.secret));
    let guarded = yield* reclaimLostSwap(ctx);
    let c = yield* readCounter(ctx.kv, ctx.scope);
    let lastCol: unknown = null;
    for (let i = 0; i < 5; i += 1) {
      const send: C.OutputType = req.fixedSend
        ? { type: "custom", data: [...req.fixedSend.outputs] }
        : req.lockSendTo
          ? { type: "p2pk", options: { pubkey: req.lockSendTo } }
          : { type: "deterministic", counter: c };
      const sc = send.type === "deterministic" ? c : null;
      const kc = sc === null ? c : c + BLOCK;
      const prep = tryRaw(() =>
        ctx.wallet.prepareSwapToSend(
          req.amount,
          [...req.proofs],
          req.includeFees ? { includeFees: true } : undefined,
          { send, keep: { type: "deterministic", counter: kc } },
        ),
      );
      const res = yield* result(
        prep.pipe(
          Effect.tap((p) =>
            guarded
              ? recordSwapAttempt(ctx, req.proofs, p, sc, kc)
              : Effect.void,
          ),
          flatMap((p) => tryRaw(() => ctx.wallet.completeSwap(p))),
        ),
      );
      if (Result.isSuccess(res)) {
        const sw = res.success;
        const kept = sw.keep.filter((p) => !offered.has(p.secret)).length;
        yield* advanceCounterTo(
          ctx.kv,
          ctx.inspector,
          ctx.scope,
          kc + kept,
          "used",
        );
        if (guarded) yield* ctx.kv.remove(attemptKey(ctx.scope));
        return sw;
      }
      const raw = res.failure;
      const err = classifyMintError(mint, raw);
      if (guarded && err._tag === "MintRejected" && err.code !== null)
        guarded = yield* reclaimLostSwap(ctx).pipe(
          Effect.orElseSucceed(() => false),
        );
      if (Core.isInsufficientBalanceError(raw))
        return yield* Core.shortFunds(mint, req.amount, req.available);
      if (
        !isRecoverableOutputCollision(raw) ||
        (req.fixedSend && (yield* req.fixedSend.alreadySigned))
      )
        return yield* err;
      lastCol = raw;
      c = yield* recoverFromCollision(
        { ...ctx, fallbackBump: BLOCK * 2 },
        c,
        raw,
      );
    }
    return yield* classifyMintError(mint, lastCol);
  });
export const swapProofsForAmount = (
  ctx: SwapCtx,
  req: SwapReq,
): Effect.Effect<
  C.SendResponse,
  | D.InsufficientFunds
  | D.MintUnreachable
  | D.MintRejected
  | D.CounterLockTimeout
> => withCounterLock(ctx.kv, ctx.scope)(swapLocked(ctx, req));
export const settleSwap = (
  ctx: SpendContext,
  offered: ReadonlyArray<D.StoredProof>,
  swapped: C.SendResponse,
  reason: string,
  alongside: ReadonlyArray<Core.ProofInsert> = [],
) =>
  gen(function* () {
    const offSec = new Set(offered.map((p) => p.secret));
    const keepSec = new Set(swapped.keep.map((p) => p.secret));
    const fresh = toNewProofs(
      swapped.keep.filter((p) => !offSec.has(p.secret)),
      ctx.mint,
      ctx.unit,
      "available",
      null,
    );
    if (!fresh) {
      yield* bookProofs(ctx, alongside);
      return null;
    }
    const consumed = offered.filter((p) => !keepSec.has(p.secret));
    const booked = yield* bookProofs(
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

// --- Quotes: durable records, in-flight guards, NUT-09 reclaim & NUT-17 ws ---
const QUOTE_TTL = 86_400;
export const QUOTE_UNPAID = "UNPAID";
export const QUOTE_ISSUED = "ISSUED";
export interface DecodedMintQuote {
  readonly quoteId: D.QuoteId;
  readonly invoice: D.Bolt11Invoice;
  readonly expiresAt: D.UnixSeconds | null;
  readonly state: string;
}
export const decodeMintQuote = (
  mint: D.MintUrl,
  raw: C.MintQuoteBolt11Response,
): Effect.Effect<DecodedMintQuote, D.MintRejected> => {
  const qid = Core.decQuoteId(raw.quote);
  const inv = Core.decInv(raw.request);
  return Option.isNone(qid) || Option.isNone(inv)
    ? fail(
        mintRejected(
          mint,
          "mint returned a mint quote without a usable invoice",
        ),
      )
    : succeed({
        quoteId: qid.value,
        invoice: inv.value,
        expiresAt: Option.getOrNull(Core.decExp(raw.expiry)),
        state: raw.state,
      });
};
export const createMintQuote = (
  w: Core.LoadedWallet,
  mint: D.MintUrl,
  a: number,
) =>
  flatMap(
    mintCall(mint, () => w.createMintQuoteBolt11(a)),
    (r) => decodeMintQuote(mint, r),
  );
export const emitQuoteState = (
  inspector: D.InspectorService,
  flow: D.QuoteStateChanged["flow"],
  q: { readonly quoteId: D.QuoteId; readonly mint: D.MintUrl },
  state: string,
  via: NonNullable<D.QuoteStateChanged["via"]> = "poll",
) =>
  inspector.emit(
    () =>
      new D.QuoteStateChanged(
        { flow, quoteId: q.quoteId, mint: q.mint, state, via },
        { disableChecks: true },
      ),
  );
type QRec = {
  readonly id: D.OperationId;
  readonly mint: D.MintUrl;
  readonly quoteId: D.QuoteId;
  readonly createdAt: D.UnixSeconds;
  readonly expiresAt: D.UnixSeconds | null;
  readonly counter: number | null;
};
type QCtx = Pick<Core.WalletDeps, "kv" | "operationStore" | "inspector">;
const legDec =
  <A, I>(s: S.Codec<A, I>) =>
  (raw: string): A | null =>
    Option.getOrNull(S.decodeUnknownOption(S.fromJsonString(s))(raw));
const quoteStore = <R extends QRec>(
  ctx: QCtx,
  kind: D.OperationKind,
  prefix: string,
  toOp: (d: Omit<R, "id">) => D.NewOperation,
  fromOp: (o: D.StoredOperation) => R | null,
  decodeLegacy: (raw: string) => Omit<R, "id"> | null,
) => {
  const opOf = (r: R) => ({ id: r.id, kind, status: "pending" as const });
  const create = (d: Omit<R, "id">) =>
    flatMap(insertOperation(ctx, toOp(d), `${kind}-record`), (s) => {
      const r = fromOp(s);
      return r
        ? succeed(r)
        : Effect.die(new Error(`stored ${kind} does not decode`));
    });
  const carryOver = Semaphore.makeUnsafe(1).withPermit(
    gen(function* () {
      for (const k of yield* ctx.kv.listKeys(prefix)) {
        const raw = yield* ctx.kv.get(k);
        const d = raw === null ? null : decodeLegacy(raw);
        if (
          d &&
          !(yield* ctx.operationStore.loadAll).some(
            (o) =>
              o.kind === kind && o.mint === d.mint && o.quoteId === d.quoteId,
          )
        )
          yield* create(d);
        yield* ctx.kv.remove(k);
      }
    }),
  );
  const all = map(ctx.operationStore.loadAll, (os) =>
    os.flatMap((o) =>
      o.kind === kind && o.status === "pending" ? (fromOp(o) ?? []) : [],
    ),
  );
  return {
    kind,
    create,
    withCounter: (r: R, counter: number) =>
      Effect.as(patchOperation(ctx, opOf(r), { counter }, "attempt"), {
        ...r,
        counter,
      }),
    settle: (r: R, status: D.OperationStatus, error?: string) =>
      patchOperation(
        ctx,
        opOf(r),
        { status, error: error ?? null },
        `${kind}-${status}`,
      ),
    read: (mint: D.MintUrl, quoteId: D.QuoteId) =>
      map(
        all,
        (rs) =>
          rs.find((r) => r.mint === mint && r.quoteId === quoteId) ?? null,
      ),
    hasLegacy: (mint: D.MintUrl, quoteId: D.QuoteId) =>
      map(
        ctx.kv.get(prefix + [mint, quoteId].map(encodeURIComponent).join(".")),
        (raw) => raw !== null && decodeLegacy(raw) !== null,
      ),
    readAll: Effect.andThen(carryOver, all),
    deadlineOf: (r: R) => r.expiresAt ?? r.createdAt + QUOTE_TTL,
  };
};
const qBase = {
  quoteId: D.QuoteId,
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
  keysetId: D.KeysetId,
  amount: D.Amount,
  invoice: D.Bolt11Invoice,
  expiresAt: S.NullOr(D.UnixSeconds),
  createdAt: D.UnixSeconds,
};
const nullInt = S.NullOr(S.Int);
const PMelt = S.Struct({
  id: D.OperationId,
  ...qBase,
  feeReserve: D.NonNegativeAmount,
  inputsTotal: D.Amount,
  counter: nullInt,
  envelope: S.NullOr(D.TokenText),
});
export type PendingMelt = typeof PMelt.Type;
const PTopup = S.Struct({
  id: D.OperationId,
  ...qBase,
  counter: nullInt,
  locked: S.Boolean,
});
export type PendingTopup = typeof PTopup.Type;
const PClaim = S.Struct({
  id: D.OperationId,
  ...qBase,
  sourceMint: D.MintUrl,
  counter: nullInt,
});
export type PendingAutoswapClaim = typeof PClaim.Type;
const decMelt = S.decodeUnknownOption(PMelt);
const decTopup = S.decodeUnknownOption(PTopup);
const decClaim = S.decodeUnknownOption(PClaim);
const decLegMelt = legDec(
  S.Struct({
    ...qBase,
    feeReserve: D.NonNegativeAmount,
    inputsTotal: D.Amount,
    blankCounter: nullInt,
  }),
);
const decLegTopup = legDec(
  S.Struct({
    ...qBase,
    mintCounter: nullInt,
    locked: S.Boolean.pipe(S.withDecodingDefaultType(succeed(false))),
  }),
);
const decLegClaim = legDec(
  S.Struct({
    ...qBase,
    expiresAt: S.optional(S.NullOr(D.UnixSeconds)),
    sourceMint: D.MintUrl,
    mintCounter: nullInt,
  }),
);
export const meltRecords = (ctx: QCtx) =>
  quoteStore<PendingMelt>(
    ctx,
    "melt",
    "linkshu.pendingMelt.",
    ({ envelope, ...d }) =>
      makeNewOperation({
        kind: "melt",
        status: "pending",
        ...d,
        tokenText: envelope,
      }),
    (o) => Option.getOrNull(decMelt({ ...o, envelope: o.tokenText })),
    (raw) => {
      const l = decLegMelt(raw);
      return l ? { ...l, counter: l.blankCounter, envelope: null } : null;
    },
  );
export const topupRecords = (ctx: QCtx) =>
  quoteStore<PendingTopup>(
    ctx,
    "topup",
    "linkshu.pendingTopup.",
    (d) => makeNewOperation({ kind: "topup", status: "pending", ...d }),
    (o) => Option.getOrNull(decTopup({ ...o, locked: o.locked ?? false })),
    (raw) => {
      const l = decLegTopup(raw);
      return l ? { ...l, counter: l.mintCounter } : null;
    },
  );
export const autoswapRecords = (ctx: QCtx) =>
  quoteStore<PendingAutoswapClaim>(
    ctx,
    "autoswap",
    "linkshu.pendingAutoswapClaim.",
    (d) => makeNewOperation({ kind: "autoswap", status: "pending", ...d }),
    (o) => Option.getOrNull(decClaim(o)),
    (raw) => {
      const l = decLegClaim(raw);
      return l
        ? { ...l, expiresAt: l.expiresAt ?? null, counter: l.mintCounter }
        : null;
    },
  );
type QKey = Pick<QRec, "mint" | "quoteId">;
const qKey = (q: QKey) => JSON.stringify([q.mint, q.quoteId]);
export const makeHeldQuotes = () => {
  const held = new Set<string>();
  const hold = (q: QKey) => {
    const k = qKey(q);
    if (held.has(k)) return false;
    held.add(k);
    return true;
  };
  const release = (q: QKey) => sync(() => void held.delete(qKey(q)));
  return {
    hold,
    release,
    holding: <A, E1, E2, R1, R2>(
      q: QKey,
      work: Effect.Effect<A, E1, R1>,
      whenHeld: Effect.Effect<A, E2, R2>,
    ): Effect.Effect<A, E1 | E2, R1 | R2> =>
      Effect.uninterruptibleMask(
        (restore): Effect.Effect<A, E1 | E2, R1 | R2> =>
          hold(q)
            ? Effect.ensuring(restore(work), release(q))
            : restore(whenHeld),
      ),
    holdPending: <R extends QRec>(records: {
      readonly readAll: Effect.Effect<ReadonlyArray<R>>;
    }) =>
      gen(function* () {
        const taken = (yield* records.readAll).filter(hold);
        if (taken.length === 0) return [];
        const reread = yield* records.readAll.pipe(
          Effect.onError(() =>
            Effect.forEach(taken, release, { discard: true }),
          ),
        );
        const byK = new Map(reread.map((r) => [qKey(r), r]));
        const out: R[] = [];
        for (const r of taken) {
          const cur = byK.get(qKey(r));
          if (cur) out.push(cur);
          else yield* release(r);
        }
        return out;
      }),
  };
};
export class UnpaidMintQuote extends D.MintRejected {
  constructor(mint: D.MintUrl) {
    super({
      mint,
      code: null,
      detail: "mint reported the settled quote as unpaid",
    });
  }
}
export class QuoteIssuedElsewhere extends D.MintRejected {}
type Claimable = QRec & {
  readonly unit: D.CurrencyUnit;
  readonly keysetId: D.KeysetId;
  readonly amount: D.Amount;
};
export interface ClaimedQuote {
  readonly operationId: D.OperationId;
  readonly tokenText: D.TokenText;
  readonly amount: D.Amount;
}
type QuoteClaimError =
  | D.MintUnreachable
  | D.MintRejected
  | D.CounterLockTimeout;
export type QuoteClaimContext<R extends Claimable> = ProofStoreDeps & {
  readonly wallet: Core.LoadedWallet;
  readonly reason: string;
  readonly mintConfig?: C.MintProofsConfig | undefined;
  readonly records: ReturnType<typeof quoteStore<R>>;
};
export const checkMintQuote = (
  w: Core.LoadedWallet,
  r: Pick<Claimable, "mint" | "quoteId">,
) => mintCall(r.mint, () => w.checkMintQuoteBolt11(r.quoteId));
const persistClaimed = <R extends Claimable>(
  ctx: QuoteClaimContext<R>,
  r: R,
  proofs: ReadonlyArray<C.Proof>,
  store = true,
) =>
  gen(function* () {
    const enc = encodeCashuProofs({
      mint: r.mint,
      unit: r.unit,
      memo: null,
      proofs,
    });
    const fresh = store
      ? toNewProofs(proofs, r.mint, r.unit, "available", null)
      : [];
    if (!enc || !fresh)
      return yield* mintRejected(
        r.mint,
        "mint returned malformed proofs from the mint quote",
      );
    if (store) yield* insertProofs(ctx, fresh, ctx.reason);
    yield* ctx.records.settle(r, "done");
    return { operationId: r.id, tokenText: enc.tokenText, amount: enc.amount };
  });
const reclaimIssued = <R extends Claimable>(
  ctx: QuoteClaimContext<R>,
  r: R,
): Effect.Effect<ClaimedQuote, QuoteClaimError> =>
  gen(function* () {
    if (r.counter === null)
      return yield* new QuoteIssuedElsewhere({
        mint: r.mint,
        code: null,
        detail: "quote already issued before this wallet reserved outputs",
      });
    const { raw, proofs: ps } = yield* restoreRange(
      ctx.wallet,
      r.mint,
      r.counter,
      BLOCK,
      r.keysetId,
      "mint returned malformed proofs from the reclaim scan",
    );
    const unstored = yield* filterUnknown(ctx.proofStore, ps);
    if (unstored.length < ps.length)
      return yield* persistClaimed(ctx, r, raw, false);
    const st = yield* checkProofStates(ctx.wallet, r.mint, unstored);
    const spendable = unspentProofs(unstored, st);
    if (spendable.length === 0)
      return yield* unstored.every((_, i) => answerAt(st, i) === "spent")
        ? new QuoteIssuedElsewhere({
            mint: r.mint,
            code: null,
            detail: "quote already issued and no reserved output is unspent",
          })
        : mintRejected(
            r.mint,
            "quote already issued and the mint has not confirmed its reserved outputs spent",
          );
    const keep = new Set(spendable.map((p) => p.secret));
    return yield* persistClaimed(
      ctx,
      r,
      raw.filter((p) => keep.has(p.secret)),
    );
  });
export const claimMintQuote = <R extends Claimable>(
  ctx: QuoteClaimContext<R>,
  pending: R,
): Effect.Effect<ClaimedQuote, QuoteClaimError> => {
  const scope: Core.CounterScope = {
    mint: pending.mint,
    unit: pending.unit,
    keysetId: pending.keysetId,
  };
  return withCounterLock(
    ctx.kv,
    scope,
  )(
    gen(function* () {
      let [rec, lastCol]: [R, unknown] = [pending, null];
      for (let i = 0; i < 5; i += 1) {
        const q = yield* checkMintQuote(ctx.wallet, rec);
        if (q.state === QUOTE_ISSUED) return yield* reclaimIssued(ctx, rec);
        if (q.state === QUOTE_UNPAID)
          return yield* new UnpaidMintQuote(rec.mint);
        const c = rec.counter ?? (yield* readCounter(ctx.kv, scope));
        // Persist slot before deriving outputs so crash resumes onto same slots.
        rec = yield* ctx.records.withCounter(rec, c);
        yield* advanceCounterTo(
          ctx.kv,
          ctx.inspector,
          scope,
          c + BLOCK,
          "used",
        );
        const res = yield* result(
          tryRaw(() =>
            ctx.wallet.mintProofsBolt11(
              rec.amount,
              rec.quoteId,
              ctx.mintConfig,
              {
                type: "deterministic",
                counter: c,
              },
            ),
          ),
        );
        if (Result.isSuccess(res))
          return yield* persistClaimed(ctx, rec, res.success);
        const raw = res.failure;
        if (!isRecoverableOutputCollision(raw))
          return yield* classifyMintError(rec.mint, raw);
        lastCol = raw;
        const bumped = yield* recoverFromCollision(
          { ...ctx, scope, fallbackBump: BLOCK },
          c,
          raw,
        );
        rec = yield* ctx.records.withCounter(rec, bumped);
      }
      return yield* classifyMintError(rec.mint, lastCol);
    }),
  );
};
type MintSocket = NonNullable<Core.LoadedWallet["mint"]["webSocketConnection"]>;
const closeLs = new WeakMap<MintSocket, Set<(e: C.NetworkError) => void>>();
const openSubs = new WeakMap<Core.LoadedWallet, number>();
const onSocketClose = (
  sock: MintSocket,
  failCb: (e: C.NetworkError) => void,
) => {
  let ls = closeLs.get(sock);
  if (!ls) {
    ls = new Set();
    closeLs.set(sock, ls);
    const active = ls;
    sock.onClose((ev) => {
      const err = new C.NetworkError(`WebSocket closed (code ${ev.code})`);
      for (const l of [...active]) l(err);
    });
  }
  ls.add(failCb);
  return () => void ls.delete(failCb);
};
export const supportsMintQuoteSubscription = (
  w: Core.LoadedWallet,
  unit: D.CurrencyUnit,
) =>
  tryOr(() => {
    const s = w.getMintInfo().isSupported(17);
    return (
      s.supported &&
      (s.params ?? []).some(
        (e) =>
          e.method === "bolt11" &&
          e.unit === unit &&
          e.commands.includes("bolt11_mint_quote"),
      )
    );
  }, false);
const RESUBSCRIBE = Schedule.min([
  Schedule.exponential(Duration.seconds(1)),
  Schedule.spaced(Duration.seconds(30)),
]);
export const awaitMintQuoteSettled = (w: Core.LoadedWallet, q: QKey) =>
  flatMap(D.Inspector.orNoop, (inspector) =>
    Effect.callback<
      C.MintQuoteBolt11Response,
      D.MintUnreachable | D.MintRejected
    >((resume) => {
      let [cancel, rmClose, done]: [
        (() => void) | null,
        (() => void) | null,
        boolean,
      ] = [null, null, false];
      openSubs.set(w, (openSubs.get(w) ?? 0) + 1);
      const stop = () => {
        if (done) return;
        done = true;
        rmClose?.();
        cancel?.();
        rmClose = cancel = null;
        const open = Math.max(0, (openSubs.get(w) ?? 1) - 1);
        openSubs.set(w, open);
        if (open === 0)
          tryOr(() => void w.mint.disconnectWebSocket(), undefined);
      };
      const onFail = (e: unknown) => {
        if (done) return;
        stop();
        resume(fail(classifyMintError(q.mint, e)));
      };
      w.on
        .mintQuoteUpdates(
          [q.quoteId],
          (u) => {
            if (done || u.state === QUOTE_UNPAID) return;
            stop();
            resume(succeed(u));
          },
          onFail,
        )
        .then((c) => {
          if (done) return c();
          cancel = c;
          const sock = w.mint.webSocketConnection;
          if (!sock)
            return onFail(new C.NetworkError("Mint websocket unavailable"));
          rmClose = onSocketClose(sock, onFail);
        })
        .catch(onFail);
      return sync(stop);
    }).pipe(
      Core.inspectFailureWith(inspector, "topup.subscribe", {
        mint: q.mint,
        quoteId: q.quoteId,
      }),
      Effect.retry(RESUBSCRIBE),
    ),
  );

// --- Envelope internals (shared by Envelope & Melt) ---
// Deterministic envelope derivation (seed + key only; never counter/keyset/amount).
export const ENVELOPE_SLOTS = 64;
const ENV_DOMAIN = utf8ToBytes("linkshu/envelope/v1");
const slotDeriver = (seed: Uint8Array, key: D.EnvelopeKey) => {
  const root = hmac(sha256, seed, concatBytes(ENV_DOMAIN, utf8ToBytes(key)));
  const msg = (label: string, slot: number) => {
    const i = new Uint8Array(4);
    new DataView(i.buffer).setUint32(0, slot);
    return concatBytes(utf8ToBytes(label), i);
  };
  return (slot: number) => ({
    secret: bytesToHex(hmac(sha256, root, msg("secret", slot))),
    r:
      BigInt(`0x${bytesToHex(hmac(sha256, root, msg("r", slot)))}`) %
      Core.SECP256K1_ORDER,
  });
};
const envOut = (
  slot: { readonly secret: string; readonly r: bigint },
  amount: number,
  id: string,
) => {
  const secret = utf8ToBytes(slot.secret);
  const { B_ } = Core.fastBlindMessage(secret, slot.r);
  return new C.OutputData(
    { amount: C.Amount.from(amount), B_: B_.toHex(true), id },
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
  for (let d = 1, rest = amount; rest > 0; d *= 2)
    if (rest % (d * 2) !== 0) {
      denoms.push(d);
      rest -= d;
    }
  return denoms.map((d, i) => envOut(at(i), d, ksId));
};
export const envelopeProbeOutputs = (
  seed: Uint8Array,
  key: D.EnvelopeKey,
  ksId: string,
) => {
  const at = slotDeriver(seed, key);
  return Array.from({ length: ENVELOPE_SLOTS }, (_, i) =>
    envOut(at(i), 0, ksId),
  );
};
export const firstEnvelopeSecret = (seed: Uint8Array, key: D.EnvelopeKey) =>
  slotDeriver(seed, key)(0).secret;
type EnvCtx = Pick<
  Core.WalletDeps,
  "proofStore" | "operationStore" | "inspector"
>;
type RefLike = { readonly mint: D.MintUrl; readonly key: D.EnvelopeKey };
export type LocalEnv = {
  readonly operation: D.StoredOperation;
  readonly tokenText: D.TokenText;
  readonly proofs: ReadonlyArray<Codec.Proof>;
};
export interface MeltOfEnvelope {
  readonly mint: D.MintUrl;
  readonly envelope: D.TokenText | null;
}
export const withEnvelopeLease = (kv: D.KeyValueStoreService, ref: RefLike) =>
  Core.withMappedLease(
    kv,
    "linkshu.envelopeLock." +
      [ref.mint, ref.key].map(encodeURIComponent).join("."),
    () => new D.EnvelopeBusy({ mint: ref.mint, key: ref.key }),
  );
const envOf = (op: D.StoredOperation): LocalEnv | null => {
  if (op.kind !== "envelope" || !op.tokenText) return null;
  const d = Codec.decodeTokenText(
    op.tokenText,
    op.keysetId ? [op.keysetId] : [],
  );
  return d
    ? { operation: op, tokenText: op.tokenText, proofs: d.proofs }
    : null;
};
const rowsOf = (ps: ReadonlyArray<D.StoredProof>, e: LocalEnv) => {
  const s = new Set(e.proofs.map((p) => p.secret));
  return ps.filter((p) => s.has(p.secret));
};
export const storedRowsOf = (ps: D.ProofStoreService, e: LocalEnv) =>
  ps.findBySecrets(e.proofs.map((p) => p.secret));
export const heldRowsOf = (ps: ReadonlyArray<D.StoredProof>, e: LocalEnv) =>
  rowsOf(ps, e).filter(
    (p) => p.state === "held" && p.operationId === e.operation.id,
  );
const reconcileRows = (ctx: EnvCtx, e: LocalEnv, reason: string) =>
  gen(function* () {
    const stored = yield* storedRowsOf(ctx.proofStore, e);
    const known = new Set(stored.map((p) => p.secret));
    const st: D.ProofState =
      e.operation.status === "pending"
        ? "held"
        : e.operation.status === "issued"
          ? "handedOut"
          : "spent";
    const fresh = domainToNewProofs(
      e.proofs.filter((p) => !known.has(p.secret)),
      e.operation.mint,
      sat,
      st,
      e.operation.id,
    );
    const stranded = stored.filter(
      (p) => p.state === "held" && p.operationId === null,
    );
    yield* bookProofs(
      ctx,
      [{ proofs: fresh, reason }],
      [
        {
          proofs: stranded,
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
  gen(function* () {
    const env =
      (yield* ctx.operationStore.loadAll)
        .filter((o) => o.mint === mint)
        .flatMap((o) => envOf(o) ?? [])
        .find((e) => e.proofs.some((p) => p.secret === firstSecret)) ?? null;
    if (env) yield* reconcileRows(ctx, env, "envelope-reconcile");
    return env;
  });
export const probeEnvelope = (
  w: Core.LoadedWallet,
  seed: Uint8Array,
  ref: RefLike,
) =>
  gen(function* () {
    const outs = envelopeProbeOutputs(seed, ref.key, w.keysetId);
    const r = yield* mintCall(ref.mint, () =>
      w.mint.restore({ outputs: outs.map((o) => o.blindedMessage) }),
    );
    const sigOf = new Map(r.outputs.map((o, i) => [o.B_, r.signatures[i]]));
    const signed = yield* mintCall(ref.mint, async () => {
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
      (yield* mintRejected(ref.mint, "mint returned malformed envelope proofs"))
    );
  });
const bySlot = Order.mapInput(Order.Number, (p: Codec.Proof) => p.amount);
export const storeEnvelope = (
  ctx: EnvCtx,
  mint: D.MintUrl,
  proofs: ReadonlyArray<Codec.Proof>,
  reason: string,
): Effect.Effect<LocalEnv, D.MintRejected> =>
  gen(function* () {
    const ordered = [...proofs].sort(bySlot);
    const enc = encodeProofs({ mint, unit: sat, memo: null, proofs: ordered });
    const first = ordered[0];
    if (!enc || !first)
      return yield* mintRejected(mint, "envelope proofs could not be encoded");
    const op = yield* createOp(
      ctx,
      {
        kind: "envelope",
        status: "pending",
        mint,
        keysetId: first.id,
        amount: enc.amount,
        tokenText: enc.tokenText,
      },
      reason,
    );
    const env = { operation: op, tokenText: enc.tokenText, proofs: ordered };
    yield* reconcileRows(ctx, env, reason);
    return env;
  });
export const envelopeOfMelt = (
  ctx: EnvCtx,
  melt: MeltOfEnvelope,
  ins: ReadonlyArray<D.StoredProof>,
): Effect.Effect<LocalEnv | null, D.MintRejected> =>
  gen(function* () {
    if (!melt.envelope) return null;
    const stored = (yield* ctx.operationStore.loadAll).find(
      (o) => o.kind === "envelope" && o.tokenText === melt.envelope,
    );
    const local = stored ? envOf(stored) : null;
    if (local) return local;
    const d = Codec.decodeTokenText(
      melt.envelope,
      ins.map((p) => p.keysetId),
    );
    return d
      ? yield* storeEnvelope(ctx, melt.mint, d.proofs, "envelope-adopt")
      : yield* mintRejected(
          melt.mint,
          "the melt's envelope text does not decode",
        );
  });
export const returnToEnvelope = (
  ctx: EnvCtx,
  melt: MeltOfEnvelope,
  ins: ReadonlyArray<D.StoredProof>,
  reason: string,
) =>
  gen(function* () {
    const env = yield* envelopeOfMelt(ctx, melt, ins);
    if (!env) return ins;
    const rows = rowsOf(ins, env);
    yield* setProofState(ctx, rows, "held", reason, env.operation.id);
    return ins.filter((p) => !rows.includes(p));
  });
export const closeIfSpent = (ctx: EnvCtx, e: LocalEnv, reason: string) =>
  gen(function* () {
    const { status } = e.operation;
    const rows = yield* storedRowsOf(ctx.proofStore, e);
    if (
      (status === "pending" || status === "issued") &&
      rows.length === e.proofs.length &&
      rows.every((p) => p.state === "spent")
    )
      yield* patchOperation(ctx, e.operation, { status: "done" }, reason);
  });

// --- Receive & reclaim internals (shared by Receive, Envelope, Tokens, Restore) ---
export const ReceiveErrorSchema = S.Union([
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
export type ReceiveErrorType = typeof ReceiveErrorSchema.Type;
export type ReceiveContext = Core.WalletDeps & {
  readonly unlockingKey?: D.P2pkUnlockingKey | null;
};
export type DeferredOp = D.StoredOperation & {
  readonly tokenText: D.TokenText;
};
type Receivable = {
  readonly tokenText: D.TokenText;
  readonly mint: D.MintUrl;
  readonly unit: D.CurrencyUnit;
  readonly memo: string | null;
  readonly amount: D.Amount;
};
type Replaced = {
  readonly operation: D.StoredOperation;
  readonly reason: string;
};
type Accepted = { readonly tokenText: D.TokenText; readonly amount: D.Amount };
export type ReceiveOrigin =
  | { readonly _tag: "fresh"; readonly automatic: boolean }
  | { readonly _tag: "replaced"; readonly replaced: Replaced }
  | {
      readonly _tag: "deferred";
      readonly deferral: DeferredOp;
      readonly recorded: Ref.Ref<boolean>;
    };
const RECV_TIMEOUT = Duration.seconds(15);
export const DEF_REASON = "deferred-receive";
export const encRecvErr = S.encodeSync(S.fromJsonString(ReceiveErrorSchema));
export const isPendDef = (o: D.StoredOperation): o is DeferredOp =>
  o.kind === "deferredReceive" &&
  o.status === "pending" &&
  o.tokenText !== null;
const within = (mint: D.MintUrl, step: string) =>
  Core.boundedMintCall(mint, RECV_TIMEOUT, `${step} did not finish in time`);
const outCount = (p: C.SwapPreview) =>
  (p.keepOutputs?.length ?? 0) + (p.sendOutputs?.length ?? 0);
export const parseReceivable = (
  text: string,
): Effect.Effect<Receivable, D.TokenParseFailed> =>
  Effect.suspend(() => {
    const err = (
      reason: D.TokenParseFailed["reason"],
      detail: string | null = null,
    ) => new D.TokenParseFailed({ reason, detail });
    if (!text.trim()) return err("empty");
    const tok = Codec.extractTokenText(text);
    if (!tok) return err("no-token-found");
    const p = Codec.parseTokenText(tok);
    if (!p) return err("undecodable");
    if (!p.mint) return err("undecodable", "token does not state its mint");
    return succeed({
      tokenText: tok,
      mint: p.mint,
      unit: p.unit ?? sat,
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
  const secs = tryOr(
    () => C.getTokenMetadata(tok).incompleteProofs.map((p) => p.secret),
    null,
  );
  if (!secs) return null;
  const own = key ? xOnly(D.p2pkPubkeyOf(key)) : null;
  const bad = secs
    .map(
      (s): ReadonlyArray<string> =>
        tryOr(
          () =>
            C.getSecretKind(s) === "P2PK"
              ? C.getP2PKExpectedWitnessPubkeys(s)
              : [],
          [],
        ),
    )
    .filter((ks) => ks.length > 0 && !ks.some((k) => xOnly(k) === own));
  return bad.length === 0
    ? null
    : new D.TokenLocked({ mint, pubkeys: [...new Set(bad.flat())] });
};
const prepSwap = (
  w: Core.LoadedWallet,
  mint: D.MintUrl,
  tok: D.TokenText,
  keysetId: D.KeysetId,
  counter: number,
) =>
  mintCall(mint, () =>
    w.prepareSwapToReceive(
      tok,
      { keysetId },
      { type: "deterministic", counter },
    ),
  );
const keepSigned = (
  ctx: ReceiveContext,
  p: Receivable,
  signed: ReadonlyArray<C.Proof>,
  fresh: ReadonlyArray<C.Proof>,
  reason: string,
): Effect.Effect<Accepted, D.MintRejected> =>
  gen(function* () {
    const enc = encodeCashuProofs({ ...p, proofs: signed });
    const rows = toNewProofs(fresh, p.mint, p.unit, "available", null);
    if (!enc || !rows) return yield* malformedSwapProofs(p.mint);
    yield* insertProofs(ctx, rows, reason);
    return { tokenText: enc.tokenText, amount: enc.amount };
  });
const swapAndKeep = (
  ctx: ReceiveContext,
  w: Core.LoadedWallet,
  scope: Core.CounterScope,
  p: Receivable,
  tr: D.StoredOperation | null,
  reason: string,
) =>
  gen(function* () {
    let lastCol: unknown = null;
    for (let i = 0; i < 5; i += 1) {
      const c = yield* readCounter(ctx.kv, scope);
      const pv = yield* prepSwap(w, scope.mint, p.tokenText, scope.keysetId, c);
      // Burned before recording so a recorded slot is never reused.
      yield* advanceCounterTo(
        ctx.kv,
        ctx.inspector,
        scope,
        c + outCount(pv),
        "used",
      );
      if (tr)
        yield* patchOperation(
          ctx,
          tr,
          { keysetId: scope.keysetId, counter: c },
          reason,
        );
      const res = yield* result(
        tryRaw(() => w.completeSwap(pv, ctx.unlockingKey ?? undefined)),
      );
      if (Result.isSuccess(res))
        return yield* keepSigned(
          ctx,
          p,
          res.success.keep,
          res.success.keep,
          reason,
        );
      const raw = res.failure;
      if (Core.isTokenAlreadySpentError(raw))
        return yield* new D.TokenAlreadySpent({ mint: scope.mint });
      if (!isRecoverableOutputCollision(raw))
        return yield* classifyMintError(scope.mint, raw);
      lastCol = raw;
      yield* recoverFromCollision(
        { ...ctx, wallet: w, scope, fallbackBump: BLOCK },
        c,
        raw,
      );
    }
    return yield* classifyMintError(scope.mint, lastCol);
  });
export const acceptAtMint = (
  ctx: ReceiveContext,
  w: Core.LoadedWallet,
  p: Receivable,
  reason: string,
) =>
  flatMap(scopeOf(p.mint, w, p.unit), (scope) =>
    withCounterLock(ctx.kv, scope)(swapAndKeep(ctx, w, scope, p, null, reason)),
  );
// Cross-context mint receive lock; acquired before counter lock to survive keyset rotations.
export const withReceiveLock = (
  kv: D.KeyValueStoreService,
  { mint, unit }: { readonly mint: D.MintUrl; readonly unit: D.CurrencyUnit },
) =>
  Core.withMappedLease(
    kv,
    "linkshu.receiveLock." + encodeURIComponent(mint),
    () => new D.CounterLockTimeout({ mint, unit, keysetId: null }),
    { acquireTimeoutMs: 30_000, pollMs: 500 },
  );
const isOpen = (o: D.StoredOperation) =>
  o.kind === "send"
    ? o.status === "issued" ||
      o.status === "pending" ||
      o.status === "externalized"
    : o.kind === "receive" && o.status !== "done";
export interface ReceivedData {
  readonly operationId: D.OperationId;
  readonly tokenText: D.TokenText;
  readonly mint: D.MintUrl;
  readonly unit: D.CurrencyUnit;
  readonly amount: D.Amount;
}
const findReopened = (
  ops: ReadonlyArray<D.StoredOperation>,
  tok: D.TokenText,
  rep: Replaced | null,
) =>
  ops.find((o) =>
    rep === null
      ? o.kind === "receive" && o.tokenText === tok && isOpen(o)
      : o.id === rep.operation.id && isOpen(o),
  ) ?? null;
const findKnown = (
  origin: ReceiveOrigin,
  tok: D.TokenText,
  ops: ReadonlyArray<D.StoredOperation>,
  ps: ReadonlyArray<D.StoredProof>,
  reopened: D.StoredOperation | null,
  dec: Codec.DecodedToken | null,
  wallet?: Core.LoadedWallet,
) => {
  if (origin._tag === "fresh" && origin.automatic && !reopened) {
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
      o.id !== reopened?.id &&
      !(o.kind === "receive" && o.status === "failed"),
  );
  if (tr) {
    if (tr.kind === "receive" && tr.status === "done" && wallet && dec) {
      const ids = new Set(wallet.keyChain.getKeysets().map((k) => k.id));
      if (dec.proofs.every((x) => ids.has(x.id))) {
        const net = tr.amount - Core.inputFeeForProofs(wallet, dec.proofs);
        if (net > 0)
          return new D.TokenAlreadyKnown({
            operationId: tr.id,
            receivedAmount: amt(net),
          });
      }
    }
    return new D.TokenAlreadyKnown({ operationId: tr.id });
  }
  if (!dec) return null;
  const secs = new Set(dec.proofs.map((x) => x.secret));
  const stored = ps.find(
    (x) => secs.has(x.secret) && (!reopened || x.operationId !== reopened.id),
  );
  return stored
    ? new D.TokenAlreadyKnown({ operationId: stored.operationId })
    : null;
};
const insertRecvOp = (
  ctx: ReceiveContext,
  p: Receivable,
  kind: "receive" | "deferredReceive",
  r: string,
) =>
  createOp(
    ctx,
    {
      kind,
      status: "pending",
      mint: p.mint,
      unit: p.unit,
      amount: p.amount,
      tokenText: p.tokenText,
    },
    r,
  );
const closeDefs = (ctx: ReceiveContext, tok: D.TokenText) =>
  flatMap(ctx.operationStore.loadAll, (ops) =>
    Effect.forEach(
      ops.filter((o) => isPendDef(o) && o.tokenText === tok),
      (d) => patchOperation(ctx, d, { status: "done" }, DEF_REASON),
      { discard: true },
    ),
  );
const deferUnusable = (
  ctx: ReceiveContext,
  p: Receivable,
  origin: ReceiveOrigin,
  err: D.MintUnreachable | D.MintRejected,
): Effect.Effect<
  never,
  D.ReceiveDeferred | D.TokenAlreadyKnown | D.MintUnreachable | D.MintRejected
> => {
  if (
    (err._tag === "MintRejected" && err.keysetOwner !== undefined) ||
    origin._tag === "replaced"
  )
    return fail(err);
  const defer = (operationId: D.OperationId) =>
    fail(
      new D.ReceiveDeferred({ mint: p.mint, operationId, amount: p.amount }),
    );
  if (origin._tag === "deferred") return defer(origin.deferral.id);
  return gen(function* () {
    const ops = yield* ctx.operationStore.loadAll;
    if (findReopened(ops, p.tokenText, null)) return yield* err;
    const dec = Codec.decodeTokenText(p.tokenText);
    const stored = dec
      ? yield* ctx.proofStore.findBySecrets(dec.proofs.map((x) => x.secret))
      : [];
    const known = findKnown(origin, p.tokenText, ops, stored, null, dec);
    if (known) return yield* known;
    const def =
      ops.find((o) => isPendDef(o) && o.tokenText === p.tokenText) ??
      (yield* insertRecvOp(ctx, p, "deferredReceive", DEF_REASON));
    return yield* defer(def.id);
  });
};
const answeredProofs = (
  w: Core.LoadedWallet,
  mint: D.MintUrl,
  ps: ReadonlyArray<Codec.Proof>,
) =>
  gen(function* () {
    const st = yield* checkProofStates(w, mint, ps);
    const spent = spentSecrets(ps, st);
    const unspent = new Set(unspentProofs(ps, st).map((x) => x.secret));
    if (spent.size + unspent.size < ps.length)
      return yield* new D.MintUnreachable({
        mint,
        detail: "mint did not report the state of every proof",
      });
    return { spent, unspent };
  });
const restorePrevReceive = (
  ctx: ReceiveContext,
  w: Core.LoadedWallet,
  p: Receivable,
  reason: string,
  tokenSpent: Effect.Effect<boolean, D.MintUnreachable | D.MintRejected>,
  tr: D.StoredOperation | null,
) =>
  gen(function* () {
    if (!tr || tr.counter === null || !tr.keysetId || !tr.tokenText)
      return null;
    const { counter, keysetId, mint, tokenText } = tr;
    const restored = yield* gen(function* () {
      const pv = yield* prepSwap(w, mint, tokenText, keysetId, counter);
      return (yield* mintCall(mint, () =>
        w.restore(counter, outCount(pv), { keysetId }),
      ).pipe(
        inspectOp(
          ctx.inspector,
          "receive.restoreAttempt",
          { mint, operationId: tr.id, counter },
          ({ proofs }) => ({
            proofs: proofs.length,
          }),
        ),
      )).proofs;
    }).pipe(Effect.catchTag("MintRejected", () => succeed([])));
    if (restored.length === 0 || !(yield* tokenSpent)) return null;
    const unstored = yield* filterUnknown(ctx.proofStore, restored);
    const d = toDomainProofs(unstored);
    if (!d) return yield* malformedSwapProofs(p.mint);
    const { unspent } = yield* answeredProofs(w, p.mint, d);
    return yield* keepSigned(
      ctx,
      p,
      restored,
      unstored.filter((x) => unspent.has(x.secret)),
      reason,
    );
  });
const dedupReceive = (
  ctx: ReceiveContext,
  w: Core.LoadedWallet,
  p: Receivable,
  dec: Codec.DecodedToken,
  origin: ReceiveOrigin,
) =>
  gen(function* () {
    const rep = origin._tag === "replaced" ? origin.replaced : null;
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
    const reopened = findReopened(ops, p.tokenText, rep);
    if (rep && !reopened)
      return yield* new D.TokenAlreadyKnown({ operationId: rep.operation.id });
    const known = findKnown(origin, p.tokenText, ops, ps, reopened, dec, w);
    if (known) return yield* known;
    return { reopened, proofs: ps };
  });
const executeReceive = (
  ctx: ReceiveContext,
  w: Core.LoadedWallet,
  scope: Core.CounterScope,
  p: Receivable,
  dec: Codec.DecodedToken,
  origin: ReceiveOrigin,
): Effect.Effect<ReceivedData, ReceiveErrorType> =>
  gen(function* () {
    const rep = origin._tag === "replaced" ? origin.replaced : null;
    const reason = rep?.reason ?? "receive";
    const mk = (op: D.StoredOperation, acc: Accepted): ReceivedData => ({
      operationId: op.id,
      tokenText: acc.tokenText,
      mint: p.mint,
      unit: p.unit,
      amount: acc.amount,
    });
    yield* dedupReceive(ctx, w, p, dec, origin);
    const fee = Core.inputFeeForProofs(w, dec.proofs);
    if (p.amount <= fee)
      return yield* Core.consumedByFee(p.mint, p.amount, fee);
    const hasNut07 = Core.supportsNut(w, 7);
    const states =
      rep?.operation.kind === "send" || !hasNut07
        ? null
        : yield* answeredProofs(w, p.mint, dec.proofs).pipe(
            within(p.mint, "the proof state check"),
            Effect.catch((e) => deferUnusable(ctx, p, origin, e)),
          );
    const { reopened, proofs } = yield* dedupReceive(ctx, w, p, dec, origin);
    if (states && states.spent.size > 0) {
      const done = yield* restorePrevReceive(
        ctx,
        w,
        p,
        reason,
        succeed(states.spent.size === dec.proofs.length),
        reopened,
      );
      if (!done || !reopened)
        return yield* new D.TokenAlreadySpent({ mint: p.mint });
      yield* patchOperation(
        ctx,
        reopened,
        { status: "done", error: null },
        reason,
      );
      yield* closeDefs(ctx, p.tokenText);
      return mk(reopened, done);
    }
    const tr =
      reopened === null
        ? yield* insertRecvOp(ctx, p, "receive", reason)
        : reopened.kind !== "receive"
          ? reopened
          : yield* Effect.as(
              patchOperation(
                ctx,
                reopened,
                { status: "pending", error: null },
                reason,
              ),
              new D.StoredOperation({
                ...reopened,
                status: "pending",
                error: null,
              }),
            );
    yield* closeDefs(ctx, p.tokenText);
    if (origin._tag === "deferred") yield* Ref.set(origin.recorded, true);
    const swap = swapAndKeep(ctx, w, scope, p, tr, reason);
    const accepted = yield* result(
      states === null && hasNut07
        ? flatMap(
            restorePrevReceive(
              ctx,
              w,
              p,
              reason,
              map(
                answeredProofs(w, p.mint, dec.proofs),
                ({ spent }) => spent.size === dec.proofs.length,
              ),
              tr,
            ),
            (r) => (r ? succeed(r) : swap),
          )
        : swap,
    );
    if (Result.isFailure(accepted)) {
      const err = accepted.failure;
      if (tr.kind === "receive")
        yield* patchOperation(
          ctx,
          tr,
          { status: "failed", error: encRecvErr(err) },
          reason,
        );
      else if (err._tag !== "MintUnreachable") {
        const claimed = err._tag === "TokenAlreadySpent";
        if (claimed)
          yield* setProofState(ctx, handedOutOf(proofs, tr), "spent", reason);
        yield* patchOperation(
          ctx,
          tr,
          { ...(claimed ? { status: "done" } : {}), error: encRecvErr(err) },
          reason,
        );
      }
      return yield* err;
    }
    if (tr.kind !== "receive")
      yield* setProofState(ctx, handedOutOf(proofs, tr), "spent", reason);
    yield* patchOperation(
      ctx,
      tr,
      { status: tr.kind === "receive" ? "done" : "returned", error: null },
      reason,
    );
    return mk(tr, accepted.success);
  });
export const receiveFrom = (
  ctx: ReceiveContext,
  text: string,
  origin: ReceiveOrigin,
): Effect.Effect<ReceivedData, ReceiveErrorType> =>
  flatMap(
    parseReceivable(text),
    (p): Effect.Effect<ReceivedData, ReceiveErrorType> => {
      const locked = lockedAgainst(
        p.mint,
        p.tokenText,
        ctx.unlockingKey ?? null,
      );
      if (locked) return fail(locked);
      const onFail = (e: D.MintUnreachable | D.MintRejected) =>
        deferUnusable(ctx, p, origin, e);
      return gen(function* () {
        const w = yield* ctx.instances
          .get(p.mint, p.unit)
          .pipe(within(p.mint, "loading the mint"), Effect.catch(onFail));
        let dec = Core.decodeWithWallet(w, p.tokenText);
        if (!dec) {
          yield* mintCall(p.mint, () => w.loadMint(true)).pipe(
            within(p.mint, "refreshing the mint's keysets"),
            Effect.catch(onFail),
          );
          dec = Core.decodeWithWallet(w, p.tokenText);
        }
        if (!dec)
          return yield* new D.TokenParseFailed({
            reason: "undecodable",
            detail: "token proofs name no keyset of the mint",
          });
        const named = new Set<string>(dec.proofs.map((x) => x.id));
        yield* mintCall(p.mint, () =>
          Promise.all(
            w.keyChain
              .getKeysets()
              .filter((k) => named.has(k.id))
              .map((k) => w.keyChain.ensureKeysetKeys(k.id)),
          ),
        ).pipe(
          within(p.mint, "loading the token's keyset keys"),
          Effect.catch(onFail),
        );
        const scope = yield* scopeOf(p.mint, w, p.unit).pipe(
          Effect.catch(onFail),
        );
        return yield* withCounterLock(
          ctx.kv,
          scope,
        )(executeReceive(ctx, w, scope, p, dec, origin));
      }).pipe(withReceiveLock(ctx.kv, p));
    },
  );
export const reclaimProofsRaw = (
  ctx: ReceiveContext,
  ids: ReadonlyArray<D.ProofId>,
) =>
  gen(function* () {
    const sel = new Set(ids);
    const cands = (yield* ctx.proofStore.loadUnspent).filter((p) =>
      sel.has(p.id),
    );
    const [reclaimed, spent] = [new Set<D.ProofId>(), new Set<D.ProofId>()];
    let amount = 0;
    for (const g of Core.byMintUnit(cands.filter((p) => p.state !== "held"))) {
      const first = g[0];
      if (!first) continue;
      const res = yield* result(
        gen(function* () {
          const w = yield* ctx.instances.get(first.mint, first.unit);
          const ps = g.map(toDomainProof);
          const st = yield* checkProofStates(w, first.mint, ps);
          const spentSet = spentSecrets(ps, st);
          const already = g.filter((p) => spentSet.has(p.secret));
          yield* setProofState(ctx, already, "spent", "reclaim");
          already.forEach((p) => spent.add(p.id));
          const unspent = unspentProofs(ps, st);
          if (unspent.length === 0) return 0;
          const enc = encodeProofs({
            mint: first.mint,
            unit: first.unit,
            memo: null,
            proofs: unspent,
          });
          if (!enc)
            return yield* mintRejected(
              first.mint,
              "stored proofs could not be encoded for reclaim",
            );
          const acc = yield* acceptAtMint(
            ctx,
            w,
            { ...enc, mint: first.mint, unit: first.unit, memo: null },
            "reclaim",
          );
          const secs = new Set(unspent.map((p) => p.secret));
          const ret = g.filter((p) => secs.has(p.secret));
          yield* setProofState(ctx, ret, "spent", "reclaim");
          ret.forEach((p) => reclaimed.add(p.id));
          return acc.amount;
        }).pipe(
          inspectOp(ctx.inspector, "tokens.reclaimMint", {
            mint: first.mint,
            proofIds: g.map((p) => p.id),
            operations: g.map((p) => ({ operationId: p.operationId })),
          }),
        ),
      );
      if (Result.isSuccess(res)) amount += res.success;
    }
    const touched = new Set(
      cands
        .filter((p) => reclaimed.has(p.id) || spent.has(p.id))
        .map((p) => p.operationId),
    );
    for (const op of yield* ctx.operationStore.loadAll) {
      if (op.kind !== "send" || !touched.has(op.id)) continue;
      const linked = yield* ctx.proofStore.findByOperation(op.id);
      if (linked.every((p) => p.state === "spent"))
        yield* patchOperation(
          ctx,
          op,
          {
            status: linked.some((p) => reclaimed.has(p.id))
              ? "returned"
              : "done",
            error: null,
          },
          "reclaim",
        );
    }
    return {
      reclaimedAmount: nonNeg(amount),
      reclaimedProofs: [...reclaimed],
      spentProofs: [...spent],
      unresolvedProofs: cands
        .filter((p) => !reclaimed.has(p.id) && !spent.has(p.id))
        .map((p) => p.id),
    };
  });
