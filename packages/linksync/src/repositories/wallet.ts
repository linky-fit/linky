import * as Ev from "@evolu/common";
import * as D from "@linky-fit/domain";
import * as S from "@linky-fit/linkshu";
import { Clock, Effect, Layer, Option, Schema } from "effect";
import type { Patch, Row, RowWrite, WriteRow } from "../core";
import { oldestPerValue } from "../core/ShardDb";
import type * as M from "../model";
import { tableRepository } from "./base";

const memoDecode = <R extends object, A>(
  decode: (input: unknown) => Option.Option<A>,
  project: (row: R) => unknown,
): ((row: R) => A | null) => {
  const cache = new WeakMap<R, A | null>();
  return (row) => {
    const c = cache.get(row);
    if (c !== undefined) return c;
    const v = Option.getOrNull(decode(project(row)));
    cache.set(row, v);
    return v;
  };
};
const compact = <A, B>(
  xs: ReadonlyArray<A>,
  fn: (a: A) => B | null,
): ReadonlyArray<B> =>
  xs.flatMap((x) => {
    const v = fn(x);
    return v === null ? [] : [v];
  });
const isoSec = (iso: string) => Math.max(1, Math.floor(Date.parse(iso) / 1000));
const s100 = D.NonEmptyString100.orThrow;
const s1k = D.NonEmptyString1000.orThrow;
const sAny = D.NonEmptyString.orThrow;
const pos = Ev.PositiveInt.orThrow;
const nn = Ev.NonNegativeInt.orThrow;

export const toStoredProof = memoDecode<M.CashuProofRow, S.StoredProof>(
  Schema.decodeUnknownOption(S.StoredProof),
  (r) => ({ ...r, C: r.c, createdAt: isoSec(r.createdAt) }),
);
export const toStoredOperation = memoDecode<
  M.CashuOperationRow,
  S.StoredOperation
>(Schema.decodeUnknownOption(S.StoredOperation), (r) => ({
  ...r,
  locked: r.locked === null ? null : r.locked === Ev.sqliteTrue,
  expiresAt: r.expiresAtSec,
  createdAt: r.createdAtSec,
}));

const toOpId = (id: string): D.CashuOperationId => {
  const d = D.CashuOperationId.fromUnknown(id);
  if (!d.ok) throw new Error("cashu operationId is not an Evolu id");
  return d.value;
};
const toErr = (error: string | null) => {
  const t = (error ?? "").trim().slice(0, 1000);
  return t ? s1k(t) : null;
};
const toProofCols = (
  p: S.NewProof,
  id: D.CashuProofId,
): WriteRow<M.LinkyDbSchema["cashuProof"]> => ({
  id,
  mint: s1k(p.mint),
  unit: s100(p.unit),
  keysetId: s100(p.keysetId),
  amount: pos(p.amount),
  secret: s1k(p.secret),
  c: s1k(p.C),
  state: s100(p.state),
  ...(p.dleq !== null && { dleq: s1k(p.dleq) }),
  ...(p.operationId !== null && { operationId: toOpId(p.operationId) }),
});
const toOpCols = (
  op: S.NewOperation,
  id: D.CashuOperationId,
): WriteRow<M.LinkyDbSchema["cashuOperation"]> => {
  const err = toErr(op.error);
  return {
    id,
    kind: s100(op.kind),
    status: s100(op.status),
    mint: s1k(op.mint),
    unit: s100(op.unit),
    amount: pos(op.amount),
    createdAtSec: pos(op.createdAt),
    ...(err !== null && { error: err }),
    ...(op.keysetId !== null && { keysetId: s100(op.keysetId) }),
    ...(op.feeReserve !== null && { feeReserve: nn(op.feeReserve) }),
    ...(op.inputsTotal !== null && { inputsTotal: pos(op.inputsTotal) }),
    ...(op.quoteId !== null && { quoteId: s1k(op.quoteId) }),
    ...(op.invoice !== null && { invoice: sAny(op.invoice) }),
    ...(op.sourceMint !== null && { sourceMint: s1k(op.sourceMint) }),
    ...(op.counter !== null && { counter: nn(op.counter) }),
    ...(op.locked !== null && {
      locked: op.locked ? Ev.sqliteTrue : Ev.sqliteFalse,
    }),
    ...(op.expiresAt !== null && { expiresAtSec: pos(op.expiresAt) }),
    ...(op.tokenText !== null && { tokenText: sAny(op.tokenText) }),
  };
};
const toProofPatch = (
  p: S.ProofPatch,
): Patch<M.LinkyDbSchema["cashuProof"]> => ({
  ...(p.state !== undefined && { state: s100(p.state) }),
  ...(p.operationId !== undefined && {
    operationId: p.operationId === null ? null : toOpId(p.operationId),
  }),
});
const toOpPatch = (
  p: S.OperationPatch,
): Patch<M.LinkyDbSchema["cashuOperation"]> => ({
  ...(p.status !== undefined && { status: s100(p.status) }),
  ...(p.keysetId !== undefined && { keysetId: s100(p.keysetId) }),
  ...(p.counter !== undefined && { counter: nn(p.counter) }),
  ...(p.error !== undefined && { error: toErr(p.error) }),
});

const mergeProofs = (
  copies: ReadonlyArray<Row<M.LinkyDbSchema["cashuProof"]>>,
) => {
  const byId = new Map<string, Row<M.LinkyDbSchema["cashuProof"]>>();
  for (const c of copies) {
    const cur = byId.get(c.id);
    if (!cur || (c.state === "spent" && cur.state !== "spent"))
      byId.set(c.id, c);
  }
  return [...byId.values()].filter(
    (r) => r.state === "spent" || r.isDeleted !== 1,
  );
};
const decodeProofs = (rows: ReadonlyArray<M.CashuProofRow>) =>
  compact(rows, toStoredProof);
const unspentFilter = {
  table: "cashuProof",
  column: "state",
  values: S.ProofState.literals.filter((s) => s !== "spent"),
} as const;
const opFilter = (values: ReadonlyArray<D.CashuOperationId>) =>
  ({
    table: "cashuProof",
    column: "operationId",
    values,
    matchTombstones: true,
  }) as const;

export interface WalletRepository {
  readonly proofs: S.ProofStoreService;
  readonly operations: S.OperationStoreService;
  readonly proofStore: Layer.Layer<S.ProofStore>;
  readonly operationStore: Layer.Layer<S.OperationStore>;
  readonly allProofs: Effect.Effect<ReadonlyArray<S.StoredProof>>;
  readonly subscribe: (listener: () => void) => () => void;
  readonly subscribeOperations: (
    operationIds: ReadonlyArray<S.OperationId>,
    listener: () => void,
  ) => () => void;
}

export const makeWalletRepository = (store: M.LinkyStore): WalletRepository => {
  const proofTbl = tableRepository(store, "cashu", "cashuProof");
  const opTbl = tableRepository(store, "cashu", "cashuOperation");

  const proofs: S.ProofStoreService = {
    write: ({ insert = [], update = [] }) =>
      Effect.gen(function* () {
        const ins = insert.map((p) => ({ p, id: D.cashuProofIdFor(p.secret) }));
        const newest = new Map<string, M.CashuProofRow>();
        if (ins.length)
          for (const c of yield* store.copiesOfIds(
            "cashu",
            "cashuProof",
            ins.map((x) => x.id),
          ))
            if (!newest.has(c.id)) newest.set(c.id, c);
        const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
        const writes: Array<RowWrite<M.LinkyDbSchema["cashuProof"]>> = [];
        const stored = ins.map(({ p, id }) => {
          const copy = newest.get(id);
          const prev = copy?.isDeleted === 1 ? undefined : copy;
          const row = toProofCols(p, id);
          writes.push(
            prev ? { kind: "update", id, patch: row } : { kind: "insert", row },
          );
          return new S.StoredProof({
            ...p,
            id: S.ProofId.make(id),
            createdAt: S.UnixSeconds.make(prev ? isoSec(prev.createdAt) : now),
          });
        });
        for (const { id, patch } of update) {
          const d = D.CashuProofId.fromUnknown(id);
          if (d.ok)
            writes.push({
              kind: "update",
              id: d.value,
              patch: toProofPatch(patch),
            });
        }
        yield* store.write("cashu", "cashuProof", writes);
        yield* proofTbl.maybeRotate;
        return stored;
      }).pipe(Effect.orDie),
    loadUnspent: Effect.map(
      store.copiesWhere(
        "cashu",
        "cashuProof",
        unspentFilter.column,
        unspentFilter.values,
      ),
      (c) => decodeProofs(mergeProofs(c).filter((r) => r.state !== "spent")),
    ),
    findBySecrets: (secrets) =>
      Effect.map(
        store.copiesOfIds(
          "cashu",
          "cashuProof",
          secrets.map(D.cashuProofIdFor),
        ),
        (c) => decodeProofs(mergeProofs(c)),
      ),
    findByOperation: (opId) => {
      const d = D.CashuOperationId.fromUnknown(opId);
      if (!d.ok) return Effect.succeed([]);
      const f = opFilter([d.value]);
      return Effect.map(
        store.copiesWhere("cashu", f.table, f.column, f.values, f),
        (c) =>
          decodeProofs(mergeProofs(c).filter((r) => r.operationId === d.value)),
      );
    },
    findOldestByKeysets: (keysetIds) =>
      Effect.gen(function* () {
        const oldest = yield* store.oldestWhere(
          "cashu",
          "cashuProof",
          "keysetId",
          keysetIds,
          "mint",
        );
        const bad = oldest.flatMap((r) =>
          toStoredProof(r) === null && r.keysetId !== null ? [r.keysetId] : [],
        );
        if (!bad.length) return decodeProofs(oldest);
        const copies = yield* store.copiesWhere(
          "cashu",
          "cashuProof",
          "keysetId",
          bad,
          { matchTombstones: true },
        );
        return decodeProofs([
          ...oldest,
          ...oldestPerValue(
            copies.filter((r) => toStoredProof(r) !== null),
            "keysetId",
            bad,
            "mint",
          ),
        ]);
      }),
  };

  const operations: S.OperationStoreService = {
    insert: (op) =>
      Effect.gen(function* () {
        const id = D.cashuOperationIdFor(S.operationKeyOf(op));
        const cols = toOpCols(op, id);
        yield* (yield* opTbl.byId(id)) === null
          ? opTbl.insert(cols)
          : opTbl.update(id, cols);
        return new S.StoredOperation({ ...op, id: S.OperationId.make(id) });
      }).pipe(Effect.orDie),
    update: (id, patch) => {
      const d = D.CashuOperationId.fromUnknown(id);
      return !d.ok
        ? Effect.void
        : opTbl.update(d.value, toOpPatch(patch)).pipe(
            Effect.catchTag("RowNotFound", () => Effect.void),
            Effect.orDie,
          );
    },
    loadAll: Effect.map(opTbl.all, (rows) => compact(rows, toStoredOperation)),
  };

  return {
    proofs,
    operations,
    proofStore: Layer.succeed(S.ProofStore, proofs),
    operationStore: Layer.succeed(S.OperationStore, operations),
    allProofs: Effect.map(store.copies("cashu", "cashuProof"), (c) =>
      decodeProofs(mergeProofs(c)),
    ),
    subscribe: (fn) => store.subscribeWhere("cashu", unspentFilter, fn),
    subscribeOperations: (opIds, fn) => {
      const ids = opIds.flatMap((id) => {
        const d = D.CashuOperationId.fromUnknown(id);
        return d.ok ? [d.value] : [];
      });
      return ids.length
        ? store.subscribeWhere("cashu", opFilter(ids), fn)
        : () => {};
    },
  };
};
