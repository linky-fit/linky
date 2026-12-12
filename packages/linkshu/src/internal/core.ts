import { MintOperationError, type Proof as CashuProof } from "@cashu/cashu-ts";
import {
  Clock,
  Data,
  Duration,
  Effect,
  Schedule,
  Schema,
  Struct,
} from "effect";
import * as D from "../domain";
import {
  CounterAdvanced,
  OperationChanged,
  OperationFailed,
  OperationSucceeded,
  ProofsChanged,
  type InspectorService,
} from "../inspector/Inspector";
import { mintCall, mintRejected, type LoadedWallet } from "../mint/Mints";
import * as Ports from "../ports";
import { Proof, toDomainProofs } from "../token/codec";

export const sat = D.CurrencyUnit.make("sat");
export const nowSeconds: Effect.Effect<number> = Effect.map(
  Clock.currentTimeMillis,
  (ms) => Math.floor(ms / 1000),
);
export const cashuAmountToNumber = (v: {
  toNumber(): number;
}): number | null => {
  try {
    const n = v.toNumber();
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
};
export const errorMessage = (e: unknown, fallback: string): string => {
  if (e instanceof Error) return String(e) || fallback;
  if (typeof e === "string") return e || fallback;
  if (
    typeof e === "object" &&
    e !== null &&
    "message" in e &&
    typeof e.message === "string"
  )
    return e.message || fallback;
  return fallback;
};
export const tryRaw = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({ try: fn, catch: (e): unknown => e });
export const pollUntil = <A, E, R>(
  poll: Effect.Effect<A, E, R>,
  opts: {
    readonly attempts: number;
    readonly interval: Duration.Input;
    readonly settled: (v: A) => boolean;
  },
): Effect.Effect<A, E, R> =>
  Effect.repeat(poll, {
    schedule: Schedule.spaced(opts.interval),
    times: opts.attempts - 1,
    until: opts.settled,
  });
export class LeaseLockTimeout extends Data.TaggedError("LeaseLockTimeout")<{
  readonly key: string;
}> {}
export interface KeyLeaseOptions {
  readonly ttlMs?: number;
  readonly acquireTimeoutMs?: number;
  readonly pollMs?: number;
}
export const withKeyLease =
  (kv: Ports.KeyValueStoreService, key: string, opts?: KeyLeaseOptions) =>
  <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E | LeaseLockTimeout, R> => {
    const ttl = opts?.ttlMs ?? 15_000;
    const timeout = opts?.acquireTimeoutMs ?? 15_000;
    const attempt: Effect.Effect<Ports.LeaseId, LeaseLockTimeout> =
      Effect.flatMap(kv.tryAcquireLease(key, ttl), (l) =>
        l === null ? new LeaseLockTimeout({ key }) : Effect.succeed(l),
      );
    const acquire =
      timeout <= 0
        ? attempt
        : attempt.pipe(
            Effect.retry(
              Schedule.spaced(opts?.pollMs ?? 50).pipe(
                Schedule.upTo({ duration: timeout }),
              ),
            ),
          );
    return Effect.acquireUseRelease(
      acquire,
      (lease) =>
        Effect.raceFirst(
          effect,
          kv
            .renewLease(key, lease, ttl)
            .pipe(Effect.delay(Duration.millis(ttl / 3)), Effect.forever),
        ),
      (lease) => kv.releaseLease(key, lease),
    );
  };
export interface CounterScope {
  readonly mint: D.MintUrl;
  readonly unit: D.CurrencyUnit;
  readonly keysetId: D.KeysetId;
}
export const DETERMINISTIC_COUNTER_KEY_PREFIX = "linkshu.detCounter.";
export const COUNTER_LOCK_KEY_PREFIX = "linkshu.detCounterLock.";
export const scopeSuffix = (s: CounterScope) =>
  [s.mint, s.unit, s.keysetId].map(encodeURIComponent).join(".");
export const deterministicCounterKey = (s: CounterScope) =>
  DETERMINISTIC_COUNTER_KEY_PREFIX + scopeSuffix(s);
export const withCounterLock =
  (
    kv: Ports.KeyValueStoreService,
    scope: CounterScope,
    opts?: KeyLeaseOptions,
  ) =>
  <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E | D.CounterLockTimeout, R> =>
    withKeyLease(
      kv,
      COUNTER_LOCK_KEY_PREFIX + scopeSuffix(scope),
      opts,
    )(effect).pipe(
      Effect.catchTag(
        "LeaseLockTimeout",
        () => new D.CounterLockTimeout({ ...scope }),
      ),
    );
export const readStoredInteger = (
  kv: Ports.KeyValueStoreService,
  key: string,
  floor: number,
) =>
  Effect.map(kv.get(key), (raw) => {
    const v = Number(raw ?? Number.NaN);
    return Number.isFinite(v) && v > floor ? Math.floor(v) : floor;
  });
// Floor 1: cashu-ts treats counter 0 as "auto-assign", ignoring explicit derivation.
export const readCounter = (kv: Ports.KeyValueStoreService, s: CounterScope) =>
  readStoredInteger(kv, deterministicCounterKey(s), 1);
export const advanceCounterTo = (
  kv: Ports.KeyValueStoreService,
  inspector: InspectorService,
  scope: CounterScope,
  target: number,
  reason: "used" | "collision-recovery" | "restore",
) =>
  Effect.gen(function* () {
    const cur = yield* readCounter(kv, scope);
    const next = Math.max(cur, Math.floor(target));
    if (next > cur) {
      yield* kv.set(deterministicCounterKey(scope), String(next));
      inspector.emit(
        () =>
          new CounterAdvanced(
            {
              ...scope,
              from: D.DeterministicCounter.make(cur),
              to: D.DeterministicCounter.make(next),
              reason,
            },
            { disableChecks: true },
          ),
      );
    }
    return next;
  });
const COLLISION_WINDOW = 100;
const mintCode = (e: unknown) =>
  e instanceof MintOperationError ? e.code : null;
const lowerMsg = (e: unknown) => errorMessage(e, "").toLowerCase();
// NUT-00 11005 / nutshell 11003; CDK 11008 (duplicate outputs); 11004 (pending orphan rows).
const isSignedOrDup = (e: unknown) =>
  [11003, 11005, 11008].includes(mintCode(e) ?? -1) ||
  /outputs (have )?already (been )?signed|already been signed before|keyset id already signed|duplicate outputs/.test(
    lowerMsg(e),
  );
export const isRecoverableOutputCollision = (e: unknown) =>
  isSignedOrDup(e) ||
  mintCode(e) === 11004 ||
  /outputs? (are|is) pending/.test(lowerMsg(e));
export const isInsufficientBalanceError = (e: unknown) =>
  lowerMsg(e).includes("not enough funds");
export const isTokenAlreadySpentError = (e: unknown) =>
  mintCode(e) === 11001 || lowerMsg(e).includes("already spent");
const yieldLoop = Effect.callback<void>((res) => {
  const t = setTimeout(() => res(Effect.void), 0);
  return Effect.sync(() => clearTimeout(t));
});
const probeLastSigned = (
  w: Pick<LoadedWallet, "restore" | "probeLastSignedCounter">,
  start: number,
  ksId: D.KeysetId,
) => {
  const probe = w.probeLastSignedCounter;
  if (!probe)
    return Effect.tryPromise(() =>
      w.restore(start, COLLISION_WINDOW, { keysetId: ksId }),
    ).pipe(
      Effect.map(({ lastCounterWithSignature: n }) =>
        typeof n === "number" && Number.isFinite(n) ? n : null,
      ),
      Effect.orElseSucceed(() => null),
    );
  return Effect.gen(function* () {
    let [cursor, last]: [number, number | null] = [start, null];
    for (let step = 0; step < 20; step += 1) {
      const found = yield* Effect.tryPromise(() =>
        probe(cursor, COLLISION_WINDOW, ksId),
      ).pipe(Effect.orElseSucceed(() => null));
      if (found === null) break;
      last = found;
      if (cursor + COLLISION_WINDOW - 1 - found >= 64) break;
      cursor = found + 1;
      yield* yieldLoop;
    }
    return last;
  });
};
export const recoverFromCollision = (
  ctx: {
    readonly kv: Ports.KeyValueStoreService;
    readonly inspector: InspectorService;
    readonly wallet: Pick<LoadedWallet, "restore" | "probeLastSignedCounter">;
    readonly scope: CounterScope;
    readonly fallbackBump: number;
  },
  counter: number,
  raw: unknown,
) =>
  Effect.gen(function* () {
    const last = isSignedOrDup(raw)
      ? yield* probeLastSigned(ctx.wallet, counter, ctx.scope.keysetId)
      : null;
    return yield* advanceCounterTo(
      ctx.kv,
      ctx.inspector,
      ctx.scope,
      last === null ? counter + ctx.fallbackBump : last + 1,
      "collision-recovery",
    );
  });
export const inspectFailureWith =
  (inspector: InspectorService, name: string, params: unknown) =>
  <A, E, R>(op: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.tapError(op, (error) =>
      Effect.sync(() =>
        inspector.emit(
          () =>
            new OperationFailed(
              { name, params, error },
              { disableChecks: true },
            ),
        ),
      ),
    );
export const inspectOperationWith =
  <A>(
    inspector: InspectorService,
    name: string,
    params: unknown,
    redact: (r: A) => unknown,
  ) =>
  <E, R>(op: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    op.pipe(
      Effect.tap((result) =>
        Effect.sync(() =>
          inspector.emit(
            () =>
              new OperationSucceeded(
                { name, params, result: redact(result) },
                { disableChecks: true },
              ),
          ),
        ),
      ),
      inspectFailureWith(inspector, name, params),
    );
export const inspectOperation =
  (inspector: InspectorService, name: string, params: unknown) =>
  <A, E, R>(op: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    inspectOperationWith<A>(inspector, name, params, (r) => r)(op);
export const redactReceipt = <
  R extends {
    readonly tokenText: D.TokenText;
    readonly proofs?: ReadonlyArray<Proof>;
  },
>(
  r: R,
) => Struct.omit(r, ["tokenText", "proofs"]);
type OpCtx = {
  readonly operationStore: Ports.OperationStoreService;
  readonly inspector: InspectorService;
};
type NewOpReq = Pick<
  Ports.NewOperation,
  "kind" | "status" | "mint" | "unit" | "amount" | "createdAt"
>;
export const makeNewOperation = (
  f: NewOpReq & Partial<Omit<Ports.NewOperation, keyof NewOpReq>>,
) =>
  new Ports.NewOperation({
    keysetId: null,
    feeReserve: null,
    inputsTotal: null,
    quoteId: null,
    invoice: null,
    sourceMint: null,
    counter: null,
    locked: null,
    expiresAt: null,
    tokenText: null,
    error: null,
    ...f,
  });
const emitOp = (
  inspector: InspectorService,
  operationId: D.OperationId,
  kind: Ports.OperationKind,
  from: Ports.OperationStatus | null,
  to: Ports.OperationStatus,
  reason: string,
) =>
  inspector.emit(
    () =>
      new OperationChanged(
        { operationId, kind, from, to, reason },
        { disableChecks: true },
      ),
  );
export const insertOperation = (
  ctx: OpCtx,
  op: Ports.NewOperation,
  reason: string,
) =>
  Effect.tap(ctx.operationStore.insert(op), (s) =>
    Effect.sync(() =>
      emitOp(ctx.inspector, s.id, s.kind, null, s.status, reason),
    ),
  );
export const patchOperation = (
  ctx: OpCtx,
  op: Pick<Ports.StoredOperation, "id" | "kind" | "status">,
  patch: Ports.OperationPatch,
  reason: string,
) =>
  Effect.tap(ctx.operationStore.update(op.id, patch), () =>
    Effect.sync(() => {
      if (patch.status !== undefined && patch.status !== op.status)
        emitOp(ctx.inspector, op.id, op.kind, op.status, patch.status, reason);
    }),
  );
export const isOlderProof = (a: Ports.StoredProof, b: Ports.StoredProof) =>
  a.createdAt < b.createdAt || (a.createdAt === b.createdAt && a.mint < b.mint);
export const totalAmount = (ps: ReadonlyArray<{ readonly amount: number }>) =>
  ps.reduce((s, p) => s + p.amount, 0);
export const amountOf = (ps: ReadonlyArray<Ports.StoredProof>) =>
  D.Amount.make(totalAmount(ps));
const decProof = Schema.decodeUnknownOption(Proof);
const mkProof = (
  p: Proof,
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
  state: Ports.ProofState,
  operationId: D.OperationId | null,
  dleq: string | null = null,
) =>
  new Ports.NewProof({
    mint,
    unit,
    keysetId: p.id,
    amount: p.amount,
    secret: p.secret,
    C: p.C,
    dleq,
    state,
    operationId,
  });
export const toNewProofs = (
  proofs: ReadonlyArray<CashuProof>,
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
  state: Ports.ProofState,
  opId: D.OperationId | null,
): ReadonlyArray<Ports.NewProof> | null => {
  const rows: Ports.NewProof[] = [];
  for (const p of proofs) {
    const d = decProof({
      id: p.id,
      amount: p.amount.toNumber(),
      secret: p.secret,
      C: p.C,
    });
    if (d._tag === "None") return null;
    rows.push(
      mkProof(
        d.value,
        mint,
        unit,
        state,
        opId,
        p.dleq === undefined ? null : JSON.stringify(p.dleq),
      ),
    );
  }
  return rows;
};
export const domainToNewProofs = (
  ps: ReadonlyArray<Proof>,
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
  state: Ports.ProofState,
  opId: D.OperationId | null,
) => ps.map((p) => mkProof(p, mint, unit, state, opId));
export const toDomainProof = (p: Ports.StoredProof) =>
  new Proof({ id: p.keysetId, amount: p.amount, secret: p.secret, C: p.C });
export const proofsAt = (
  ps: ReadonlyArray<Ports.StoredProof>,
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
) => ps.filter((p) => p.mint === mint && p.unit === unit);
export const storedSecrets = (ps: ReadonlyArray<Ports.StoredProof>) =>
  new Set(ps.map((p) => p.secret));
export const knownSecretsOf = (
  store: Ports.ProofStoreService,
  ps: ReadonlyArray<{ readonly secret: string }>,
) => Effect.map(store.findBySecrets(ps.map((p) => p.secret)), storedSecrets);
export const filterUnknown = <T extends { readonly secret: string }>(
  store: Ports.ProofStoreService,
  ps: ReadonlyArray<T>,
) =>
  Effect.map(knownSecretsOf(store, ps), (known) =>
    ps.filter((p) => !known.has(p.secret)),
  );
export const availableAt = (
  store: Ports.ProofStoreService,
  mint: D.MintUrl,
  unit = sat,
) =>
  Effect.map(store.loadUnspent, (ps) =>
    proofsAt(ps, mint, unit).filter((p) => p.state === "available"),
  );
type ProofCtx = {
  readonly proofStore: Ports.ProofStoreService;
  readonly inspector: InspectorService;
};
export interface ProofInsert {
  readonly proofs: ReadonlyArray<Ports.NewProof>;
  readonly reason: string;
}
type ProofMove = {
  readonly proofs: ReadonlyArray<Ports.StoredProof>;
  readonly state: Ports.ProofState;
  readonly reason: string;
  readonly operationId?: D.OperationId | null | undefined;
};
const emitProofs = (
  inspector: InspectorService,
  ps: ReadonlyArray<Ports.NewProof | Ports.StoredProof>,
  from: Ports.ProofState | null,
  to: Ports.ProofState,
  operationId: D.OperationId | null,
  reason: string,
) => {
  if (!ps[0]) return;
  const { mint } = ps[0];
  inspector.emit(
    () =>
      new ProofsChanged(
        {
          mint,
          count: ps.length,
          amount: D.NonNegativeAmount.make(totalAmount(ps)),
          from,
          to,
          operationId,
          reason,
        },
        { disableChecks: true },
      ),
  );
};
export const bookProofs = (
  ctx: ProofCtx,
  inserts: ReadonlyArray<ProofInsert>,
  moves: ReadonlyArray<ProofMove> = [],
) =>
  Effect.gen(function* () {
    const insert = inserts.flatMap((i) => i.proofs);
    const update = moves.flatMap(({ proofs, state, operationId }) => {
      const patch =
        operationId === undefined ? { state } : { state, operationId };
      return proofs.map((p) => ({ id: p.id, patch }));
    });
    if (insert.length === 0 && update.length === 0)
      return inserts.map(() => []);
    const stored = yield* ctx.proofStore.write({ insert, update });
    let off = 0;
    const booked = inserts.map(({ proofs, reason }) => {
      const g = stored.slice(off, (off += proofs.length));
      if (g[0])
        emitProofs(
          ctx.inspector,
          g,
          null,
          g[0].state,
          g[0].operationId,
          reason,
        );
      return g;
    });
    for (const { proofs, state, reason, operationId } of moves) {
      const byFrom = new Map<Ports.ProofState, Ports.StoredProof[]>();
      for (const p of proofs)
        byFrom.set(p.state, [...(byFrom.get(p.state) ?? []), p]);
      for (const [from, g] of byFrom)
        emitProofs(
          ctx.inspector,
          g,
          from,
          state,
          operationId === undefined ? (g[0]?.operationId ?? null) : operationId,
          reason,
        );
    }
    return booked;
  });
export const insertProofs = (
  ctx: ProofCtx,
  proofs: ReadonlyArray<Ports.NewProof>,
  reason: string,
) => Effect.map(bookProofs(ctx, [{ proofs, reason }]), ([s]) => s ?? []);
export const setProofState = (
  ctx: ProofCtx,
  proofs: ReadonlyArray<Ports.StoredProof>,
  state: Ports.ProofState,
  reason: string,
  operationId?: D.OperationId | null,
) =>
  Effect.asVoid(bookProofs(ctx, [], [{ proofs, state, reason, operationId }]));
export interface ProofStateEntry {
  readonly state: string;
}
export type ProofAnswer = "unspent" | "pending" | "spent" | "unknown";
const UNKNOWN: ProofStateEntry = { state: "" };
const stateAt = (st: ReadonlyArray<ProofStateEntry>, i: number) =>
  st[i]?.state.trim().toUpperCase() ?? null;
const toEntry = (e: unknown): ProofStateEntry => {
  if (typeof e !== "object" || e === null) return UNKNOWN;
  const s: unknown = Reflect.get(e, "state");
  return typeof s === "string" ? { state: s } : UNKNOWN;
};
export const checkProofStates = (
  w: LoadedWallet,
  mint: D.MintUrl,
  ps: ReadonlyArray<Pick<Proof, "secret" | "id">>,
) => {
  if (ps.length === 0)
    return Effect.succeed<ReadonlyArray<ProofStateEntry>>([]);
  const chunks = Array.from({ length: Math.ceil(ps.length / 100) }, (_, i) =>
    ps.slice(i * 100, (i + 1) * 100),
  );
  return Effect.forEach(
    chunks,
    (ch) =>
      mintCall(mint, () =>
        w.checkProofsStates(ch.map(({ secret, id }) => ({ secret, id }))),
      ).pipe(
        Effect.map((raw) =>
          Array.from({ length: ch.length }, (_, i) =>
            Array.isArray(raw) ? toEntry(raw[i]) : UNKNOWN,
          ),
        ),
      ),
    { concurrency: 6 },
  ).pipe(Effect.map((c) => c.flat()));
};
export const answerAt = (
  st: ReadonlyArray<ProofStateEntry>,
  i: number,
): ProofAnswer => {
  const r = stateAt(st, i);
  return r === "UNSPENT"
    ? "unspent"
    : r === "PENDING"
      ? "pending"
      : r === "SPENT"
        ? "spent"
        : "unknown";
};
export const spentSecrets = (
  ps: ReadonlyArray<Proof>,
  st: ReadonlyArray<ProofStateEntry>,
) =>
  new Set(ps.filter((_, i) => stateAt(st, i) === "SPENT").map((p) => p.secret));
export const unspentProofs = (
  ps: ReadonlyArray<Proof>,
  st: ReadonlyArray<ProofStateEntry>,
) => ps.filter((_, i) => stateAt(st, i) === "UNSPENT");
export const restoreRange = (
  w: LoadedWallet,
  mint: D.MintUrl,
  start: number,
  count: number,
  keysetId: D.KeysetId,
  errMsg: string,
) =>
  Effect.flatMap(
    mintCall(mint, () => w.restore(start, count, { keysetId })),
    (r) => {
      const ps = toDomainProofs(r.proofs);
      return ps
        ? Effect.succeed({ raw: r.proofs, proofs: ps })
        : Effect.fail(mintRejected(mint, errMsg));
    },
  );
export const unspentFromRestore = (
  proofStore: Ports.ProofStoreService,
  w: LoadedWallet,
  mint: D.MintUrl,
  ps: ReadonlyArray<Proof>,
) =>
  Effect.flatMap(filterUnknown(proofStore, ps), (unstored) =>
    Effect.map(checkProofStates(w, mint, unstored), (st) =>
      unspentProofs(unstored, st),
    ),
  );
