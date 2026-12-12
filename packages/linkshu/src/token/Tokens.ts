import { Context, Effect, Layer, Result, Schema as S } from "effect";
import * as D from "../domain";
import * as Core from "../internal/core";
import { meltRecords } from "../internal/quotes";
import * as Mints from "../mint/Mints";
import * as P from "../ports";
import * as Recv from "../receive/Receive";
import * as Codec from "./codec";

export class InvalidTransferTransition extends S.TaggedError<InvalidTransferTransition>()(
  "InvalidTransferTransition",
  {
    operationId: D.OperationId,
    from: P.OperationStatus,
    to: P.OperationStatus,
  },
) {}
export class TokenTransfer extends S.Class<TokenTransfer>("TokenTransfer")({
  id: D.OperationId,
  kind: S.Literals(["send", "receive"]),
  status: P.OperationStatus,
  tokenText: D.TokenText,
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
  amount: D.Amount,
  error: S.NullOr(S.String),
  createdAt: D.UnixSeconds,
}) {}
export class MintBalance extends S.Class<MintBalance>("MintBalance")({
  mint: D.MintUrl,
  amount: D.NonNegativeAmount,
}) {}
export class WalletBalances extends S.Class<WalletBalances>("WalletBalances")({
  total: D.NonNegativeAmount,
  spendable: D.NonNegativeAmount,
  perMint: S.Array(MintBalance),
}) {}
export class ImportProofDraft extends S.Class<ImportProofDraft>(
  "ImportProofDraft",
)({
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
  keysetId: D.KeysetId,
  amount: D.Amount,
  secret: S.NonEmptyString,
  C: S.String.check(S.isPattern(/^(?:[0-9a-f]{2})+$/i)),
  dleq: S.NullOr(S.String),
  state: P.ProofState,
  operationId: S.NullOr(D.OperationId),
}) {}
export class ReclaimReport extends S.Class<ReclaimReport>("ReclaimReport")({
  reclaimedAmount: D.NonNegativeAmount,
  reclaimedProofs: S.Array(D.ProofId),
  spentProofs: S.Array(D.ProofId),
  unresolvedProofs: S.Array(D.ProofId),
}) {}
export class LegacyTokenRow extends S.Class<LegacyTokenRow>("LegacyTokenRow")({
  id: S.Trimmed.check(S.isNonEmpty()),
  originalTokenText: D.TokenText,
  tokenText: D.TokenText,
  state: S.Literals([
    "pending",
    "accepted",
    "reserved",
    "issued",
    "externalized",
    "error",
  ]),
  error: S.NullOr(S.String),
  createdAt: D.UnixSeconds,
}) {}
export class LegacyIngestReport extends S.Class<LegacyIngestReport>(
  "LegacyIngestReport",
)({
  ingestedRows: S.Int,
  proofs: S.Int,
}) {}
const isTransfer = (o: P.StoredOperation) =>
  o.kind === "send" || o.kind === "receive";
const isForgettable = (o: P.StoredOperation) =>
  isTransfer(o) || o.kind === "deferredReceive";
const forgettableFrom = (o: P.StoredOperation) =>
  o.kind === "send"
    ? ["issued", "pending", "externalized"]
    : o.kind === "receive"
      ? ["pending", "failed"]
      : ["pending"];
const transfersOf = (
  ops: ReadonlyArray<P.StoredOperation>,
): ReadonlyArray<TokenTransfer> =>
  ops.flatMap((o) =>
    (o.kind !== "send" && o.kind !== "receive") || !o.tokenText
      ? []
      : [new TokenTransfer({ ...o, kind: o.kind, tokenText: o.tokenText })],
  );
const newestFirst = <T extends { readonly createdAt: number }>(
  rows: ReadonlyArray<T>,
): ReadonlyArray<T> => [...rows].sort((a, b) => b.createdAt - a.createdAt);
const balancesOf = (ps: ReadonlyArray<P.StoredProof>) => {
  const m = new Map<D.MintUrl, number>();
  for (const p of ps)
    if (p.state === "available") m.set(p.mint, (m.get(p.mint) ?? 0) + p.amount);
  const vals = [...m.values()];
  return new WalletBalances({
    total: D.NonNegativeAmount.make(vals.reduce((a, b) => a + b, 0)),
    spendable: D.NonNegativeAmount.make(Math.max(0, ...vals)),
    perMint: [...m].map(
      ([mint, amount]) =>
        new MintBalance({ mint, amount: D.NonNegativeAmount.make(amount) }),
    ),
  });
};
const isSpentJson = (err: string | null) => {
  if (!err) return false;
  try {
    const p: unknown = JSON.parse(err);
    return (
      typeof p === "object" &&
      p !== null &&
      Reflect.get(p, "_tag") === "TokenAlreadySpent"
    );
  } catch {
    return false;
  }
};
export const reclaimProofs = (
  ctx: Recv.ReceiveContext,
  ids: ReadonlyArray<D.ProofId>,
) =>
  Effect.gen(function* () {
    const sel = new Set(ids);
    const cands = (yield* ctx.proofStore.loadUnspent).filter((p) =>
      sel.has(p.id),
    );
    const groups = new Map<string, P.StoredProof[]>();
    for (const p of cands) {
      if (p.state === "held") continue;
      const k = `${p.mint}|${p.unit}`;
      groups.set(k, [...(groups.get(k) ?? []), p]);
    }
    const reclaimed = new Set<D.ProofId>();
    const spent = new Set<D.ProofId>();
    let amount = 0;
    for (const g of groups.values()) {
      const first = g[0];
      if (!first) continue;
      const res = yield* Effect.result(
        Effect.gen(function* () {
          const w = yield* ctx.instances.get(first.mint, first.unit);
          const ps = g.map(Core.toDomainProof);
          const st = yield* Core.checkProofStates(w, first.mint, ps);
          const spentSet = Core.spentSecrets(ps, st);
          const already = g.filter((p) => spentSet.has(p.secret));
          yield* Core.setProofState(ctx, already, "spent", "reclaim");
          already.forEach((p) => spent.add(p.id));
          const unspent = Core.unspentProofs(ps, st);
          if (unspent.length === 0) return 0;
          const enc = Codec.encodeProofs({
            mint: first.mint,
            unit: first.unit,
            memo: null,
            proofs: unspent,
          });
          if (!enc)
            return yield* Mints.mintRejected(
              first.mint,
              "stored proofs could not be encoded for reclaim",
            );
          const acc = yield* Recv.acceptAtMint(
            ctx,
            w,
            { ...enc, mint: first.mint, unit: first.unit, memo: null },
            "reclaim",
          );
          const secs = new Set(unspent.map((p) => p.secret));
          const ret = g.filter((p) => secs.has(p.secret));
          yield* Core.setProofState(ctx, ret, "spent", "reclaim");
          ret.forEach((p) => reclaimed.add(p.id));
          return acc.amount;
        }).pipe(
          Core.inspectOperation(ctx.inspector, "tokens.reclaimMint", {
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
        yield* Core.patchOperation(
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
    return new ReclaimReport({
      reclaimedAmount: D.NonNegativeAmount.make(amount),
      reclaimedProofs: [...reclaimed],
      spentProofs: [...spent],
      unresolvedProofs: cands
        .filter((p) => !reclaimed.has(p.id) && !spent.has(p.id))
        .map((p) => p.id),
    });
  }).pipe(
    Core.inspectOperation(ctx.inspector, "tokens.reclaim", { proofIds: ids }),
  );
const makeTokens = Effect.gen(function* () {
  const ctx = yield* Mints.walletDeps;
  const { kv, proofStore, operationStore, instances, inspector } = ctx;
  const melts = meltRecords(ctx);
  const operations = Effect.map(operationStore.loadAll, newestFirst);
  const proofsOf = (id: D.OperationId) =>
    Effect.map(proofStore.findByOperation(id), newestFirst);
  const requireOp = (
    operationId: D.OperationId,
    accepts: (op: P.StoredOperation) => boolean = isTransfer,
  ) =>
    Effect.flatMap(operationStore.loadAll, (rows) => {
      const op = rows.find((c) => c.id === operationId && accepts(c));
      return op
        ? Effect.succeed(op)
        : Effect.fail(new D.OperationNotFound({ operationId }));
    });
  const transitionSend = (
    operationId: D.OperationId,
    from: ReadonlyArray<P.OperationStatus>,
    to: P.OperationStatus,
    opName: string,
    proofState?: P.ProofState,
  ): Effect.Effect<void, D.OperationNotFound | InvalidTransferTransition> =>
    Effect.gen(function* () {
      const t = yield* requireOp(operationId);
      if (t.kind !== "send" || !from.includes(t.status))
        return yield* new InvalidTransferTransition({
          operationId,
          from: t.status,
          to,
        });
      if (proofState)
        yield* Core.setProofState(
          ctx,
          (yield* proofsOf(t.id)).filter((p) => p.state !== "spent"),
          proofState,
          opName,
        );
      yield* Core.patchOperation(ctx, t, { status: to }, opName);
    }).pipe(
      Core.inspectOperation(inspector, `tokens.${opName}`, { operationId }),
    );
  const close = (op: P.StoredOperation) =>
    forgettableFrom(op).includes(op.status)
      ? Core.patchOperation(ctx, op, { status: "done" }, "forget")
      : new InvalidTransferTransition({
          operationId: op.id,
          from: op.status,
          to: "done",
        });
  const decodeStored = (
    text: string,
  ): Effect.Effect<Codec.DecodedToken | null> =>
    Effect.gen(function* () {
      const dec = Codec.decodeTokenText(text);
      if (dec) return dec;
      const p = Codec.parseTokenText(text);
      if (!p?.mint) return null;
      const w = yield* Effect.option(instances.get(p.mint, p.unit ?? Core.sat));
      return w._tag === "None"
        ? null
        : Codec.decodeTokenText(
            text,
            w.value.keyChain.getKeysets().map((k) => k.id),
          );
    });
  return {
    unspentProofs: Effect.map(proofStore.loadUnspent, newestFirst),
    proofsOf,
    operations,
    transfers: Effect.map(operations, transfersOf),
    balances: Effect.map(proofStore.loadUnspent, balancesOf),
    snapshot: Effect.map(
      Effect.all([proofStore.loadUnspent, operations]),
      ([u, ops]) => ({
        unspentProofs: newestFirst(u),
        operations: ops,
        balances: balancesOf(u),
        transfers: transfersOf(ops),
      }),
    ),
    markIssued: (id: D.OperationId) =>
      transitionSend(id, ["pending"], "issued", "markIssued"),
    markExternalized: (id: D.OperationId) =>
      transitionSend(
        id,
        ["issued", "pending"],
        "externalized",
        "markExternalized",
        "externalized",
      ),
    forget: (
      operationId: D.OperationId,
    ): Effect.Effect<
      void,
      D.OperationNotFound | InvalidTransferTransition | D.CounterLockTimeout
    > =>
      Effect.flatMap(requireOp(operationId, isForgettable), (op) =>
        op.kind === "deferredReceive"
          ? Effect.flatMap(requireOp(operationId, isForgettable), close).pipe(
              Recv.withReceiveLock(kv, op),
            )
          : close(op),
      ).pipe(
        Core.inspectOperation(inspector, "tokens.forget", { operationId }),
      ),
    returnToWallet: (
      operationId: D.OperationId,
      opts: Recv.ReceiveUnlockOptions = {},
    ): Effect.Effect<
      Recv.ReceiveReceipt,
      Recv.ReceiveError | D.OperationNotFound | InvalidTransferTransition
    > =>
      Effect.gen(function* () {
        const t = yield* requireOp(operationId);
        if (!forgettableFrom(t).includes(t.status) || !t.tokenText)
          return yield* new InvalidTransferTransition({
            operationId,
            from: t.status,
            to: t.kind === "send" ? "returned" : "done",
          });
        return yield* Recv.receiveReplaced(
          { ...ctx, unlockingKey: opts.unlockingKey ?? null },
          t.tokenText,
          { operation: t, reason: "returnToWallet" },
        );
      }).pipe(
        Core.inspectOperationWith(
          inspector,
          "tokens.returnToWallet",
          { operationId },
          Core.redactReceipt,
        ),
      ),
    reclaim: (ids: ReadonlyArray<D.ProofId>) => reclaimProofs(ctx, ids),
    importProofs: (drafts: ReadonlyArray<ImportProofDraft>) =>
      Effect.gen(function* () {
        const fresh = (yield* Core.filterUnknown(proofStore, drafts)).map(
          (d) => new P.NewProof({ ...d }),
        );
        yield* Core.insertProofs(ctx, fresh, "import");
        return fresh.length;
      }).pipe(
        Core.inspectOperation(inspector, "tokens.importProofs", {
          count: drafts.length,
        }),
      ),
    importOperation: (draft: P.NewOperation) =>
      Effect.map(Core.insertOperation(ctx, draft, "import"), (s) => s.id).pipe(
        Core.inspectOperation(inspector, "tokens.importOperation", {
          kind: draft.kind,
        }),
      ),
    adoptToken: (
      text: string,
    ): Effect.Effect<D.NonNegativeAmount, D.TokenParseFailed> =>
      Effect.gen(function* () {
        const dec = yield* decodeStored(
          (yield* Recv.parseReceivable(text)).tokenText,
        );
        if (!dec)
          return yield* new D.TokenParseFailed({
            reason: "undecodable",
            detail: "token proofs could not be decoded",
          });
        const fresh = yield* Core.filterUnknown(proofStore, dec.proofs);
        yield* Core.insertProofs(
          ctx,
          Core.domainToNewProofs(fresh, dec.mint, dec.unit, "available", null),
          "adopt",
        );
        return D.NonNegativeAmount.make(Core.totalAmount(fresh));
      }).pipe(Core.inspectOperation(inspector, "tokens.adoptToken", {})),
    ingestLegacyRows: (rows: ReadonlyArray<LegacyTokenRow>) =>
      Effect.gen(function* () {
        const stored = yield* proofStore.loadUnspent;
        const heldByNone = new Map(
          stored
            .filter((p) => p.state === "held" && !p.operationId)
            .map((p) => [p.secret, p]),
        );
        const pendingMelts = yield* melts.readAll;
        const holderOf = new Map(
          stored
            .filter((p) => p.state === "held")
            .map((p) => [p.secret, p.operationId]),
        );
        const linked = new Set(holderOf.values());
        let [ingestedRows, proofs] = [0, 0];
        for (const row of rows) {
          if (row.state === "pending") continue;
          const dec = yield* decodeStored(row.tokenText);
          if (!dec) continue;
          const fresh = yield* Core.filterUnknown(proofStore, dec.proofs);
          const stranded =
            row.state === "reserved"
              ? dec.proofs.flatMap((p) => heldByNone.get(p.secret) ?? [])
              : [];
          if (fresh.length === 0 && stranded.length === 0) continue;
          stranded.forEach((p) => heldByNone.delete(p.secret));
          let state: P.ProofState = "available";
          let opId: D.OperationId | null = null;
          if (row.state === "reserved") {
            const total = Core.totalAmount(dec.proofs);
            const holders = new Set(
              dec.proofs.map((p) => holderOf.get(p.secret)),
            );
            const m =
              pendingMelts.find((c) => holders.has(c.id)) ??
              pendingMelts.find(
                (c) =>
                  c.mint === dec.mint &&
                  c.inputsTotal === total &&
                  !linked.has(c.id),
              );
            if (m) {
              state = "held";
              opId = m.id;
              linked.add(m.id);
            }
          } else if (row.state === "issued" || row.state === "externalized") {
            state = row.state === "issued" ? "handedOut" : "externalized";
            opId = (yield* Core.insertOperation(
              ctx,
              Core.makeNewOperation({
                kind: "send",
                status: row.state,
                mint: dec.mint,
                unit: dec.unit,
                amount: D.Amount.make(Core.totalAmount(dec.proofs)),
                createdAt: row.createdAt,
                tokenText: row.tokenText,
              }),
              "legacy-ingest",
            )).id;
          } else if (row.state === "error" && isSpentJson(row.error))
            state = "spent";
          yield* Core.bookProofs(
            ctx,
            [
              {
                proofs: Core.domainToNewProofs(
                  fresh,
                  dec.mint,
                  dec.unit,
                  state,
                  opId,
                ),
                reason: "legacy-ingest",
              },
            ],
            [
              {
                proofs: stranded,
                state,
                reason: "legacy-ingest",
                operationId: opId,
              },
            ],
          );
          ingestedRows += fresh.length > 0 ? 1 : 0;
          proofs += fresh.length;
        }
        return new LegacyIngestReport({ ingestedRows, proofs });
      }).pipe(
        Core.inspectOperation(inspector, "tokens.ingestLegacyRows", {
          rows: rows.length,
        }),
      ),
  } as const;
});
/** Inventory read model and caller-initiated transfer state transitions. */
export class Tokens extends Context.Service<Tokens>()("linkshu/Tokens", {
  make: makeTokens,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(Mints.WalletInstances.layer),
  );
}
