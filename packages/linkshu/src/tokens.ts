import { Context, Effect, Layer, Schema as S } from "effect";
import * as Codec from "./codec";
import * as D from "./domain";
import * as Core from "./internal/core";
import * as Flows from "./internal/flows";
import {
  ReceiveReceipt,
  type ReceiveError,
  type ReceiveUnlockOptions,
} from "./receive";

// --- Tokens ---
export class InvalidTransferTransition extends S.TaggedError<InvalidTransferTransition>()(
  "InvalidTransferTransition",
  {
    operationId: D.OperationId,
    from: D.OperationStatus,
    to: D.OperationStatus,
  },
) {}
export class TokenTransfer extends S.Class<TokenTransfer>("TokenTransfer")({
  id: D.OperationId,
  kind: S.Literals(["send", "receive"]),
  status: D.OperationStatus,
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
  state: D.ProofState,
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
)({ ingestedRows: S.Int, proofs: S.Int }) {}
const isTransfer = (o: D.StoredOperation) =>
  o.kind === "send" || o.kind === "receive";
const isForgettable = (o: D.StoredOperation) =>
  isTransfer(o) || o.kind === "deferredReceive";
const forgettableFrom = (o: D.StoredOperation) =>
  o.kind === "send"
    ? ["issued", "pending", "externalized"]
    : o.kind === "receive"
      ? ["pending", "failed"]
      : ["pending"];
const transfersOf = (
  ops: ReadonlyArray<D.StoredOperation>,
): ReadonlyArray<TokenTransfer> =>
  ops.flatMap((o) =>
    (o.kind !== "send" && o.kind !== "receive") || !o.tokenText
      ? []
      : [new TokenTransfer({ ...o, kind: o.kind, tokenText: o.tokenText })],
  );
const newestFirst = <T extends { readonly createdAt: number }>(
  rows: ReadonlyArray<T>,
): ReadonlyArray<T> => [...rows].sort((a, b) => b.createdAt - a.createdAt);
const balancesOf = (ps: ReadonlyArray<D.StoredProof>) => {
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
const isSpentJson = (err: string | null) =>
  err !== null &&
  Core.tryOr(() => {
    const p: unknown = JSON.parse(err);
    return (
      typeof p === "object" &&
      p !== null &&
      Reflect.get(p, "_tag") === "TokenAlreadySpent"
    );
  }, false);
const makeTokens = Effect.gen(function* () {
  const ctx = yield* Core.walletDeps;
  const { kv, proofStore, operationStore, instances } = ctx;
  const { ins, book, setState, patchOp } = Core.makeTools(ctx, "tokens");
  const melts = Flows.meltRecords(ctx);
  const operations = Effect.map(operationStore.loadAll, newestFirst);
  const proofsOf = (id: D.OperationId) =>
    Effect.map(proofStore.findByOperation(id), newestFirst);
  const requireOp = (
    operationId: D.OperationId,
    accepts: (op: D.StoredOperation) => boolean = isTransfer,
  ) =>
    Effect.flatMap(operationStore.loadAll, (rows) => {
      const op = rows.find((c) => c.id === operationId && accepts(c));
      return op
        ? Effect.succeed(op)
        : Effect.fail(new D.OperationNotFound({ operationId }));
    });
  const transitionSend = (
    operationId: D.OperationId,
    from: ReadonlyArray<D.OperationStatus>,
    to: D.OperationStatus,
    opName: string,
    proofState?: D.ProofState,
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
        yield* setState(
          (yield* proofsOf(t.id)).filter((p) => p.state !== "spent"),
          proofState,
          opName,
        );
      yield* patchOp(t, { status: to }, opName);
    }).pipe(ins(opName, { operationId }));
  const close = (op: D.StoredOperation) =>
    forgettableFrom(op).includes(op.status)
      ? patchOp(op, { status: "done" }, "forget")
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
      return w._tag === "None" ? null : Core.decodeWithWallet(w.value, text);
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
              Flows.withReceiveLock(kv, op),
            )
          : close(op),
      ).pipe(ins("forget", { operationId })),
    returnToWallet: (
      operationId: D.OperationId,
      opts: ReceiveUnlockOptions = {},
    ): Effect.Effect<
      ReceiveReceipt,
      ReceiveError | D.OperationNotFound | InvalidTransferTransition
    > =>
      Effect.gen(function* () {
        const t = yield* requireOp(operationId);
        if (!forgettableFrom(t).includes(t.status) || !t.tokenText)
          return yield* new InvalidTransferTransition({
            operationId,
            from: t.status,
            to: t.kind === "send" ? "returned" : "done",
          });
        return new ReceiveReceipt(
          yield* Flows.receiveFrom(
            { ...ctx, unlockingKey: opts.unlockingKey ?? null },
            t.tokenText,
            {
              _tag: "replaced",
              replaced: { operation: t, reason: "returnToWallet" },
            },
          ),
        );
      }).pipe(ins("returnToWallet", { operationId }, Core.redactReceipt)),
    reclaim: (ids: ReadonlyArray<D.ProofId>) =>
      Effect.map(
        Flows.reclaimProofsRaw(ctx, ids),
        (r) => new ReclaimReport(r),
      ).pipe(ins("reclaim", { proofIds: ids })),
    importProofs: (drafts: ReadonlyArray<ImportProofDraft>) =>
      Effect.gen(function* () {
        const fresh = (yield* Core.filterUnknown(proofStore, drafts)).map(
          (d) => new D.NewProof({ ...d }),
        );
        yield* Core.insertProofs(ctx, fresh, "import");
        return fresh.length;
      }).pipe(ins("importProofs", { count: drafts.length })),
    importOperation: (draft: D.NewOperation) =>
      Effect.map(Core.insertOperation(ctx, draft, "import"), (s) => s.id).pipe(
        ins("importOperation", { kind: draft.kind }),
      ),
    adoptToken: (
      text: string,
    ): Effect.Effect<D.NonNegativeAmount, D.TokenParseFailed> =>
      Effect.gen(function* () {
        const dec = yield* decodeStored(
          (yield* Flows.parseReceivable(text)).tokenText,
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
      }).pipe(ins("adoptToken")),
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
          let state: D.ProofState = "available";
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
          yield* book(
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
      }).pipe(ins("ingestLegacyRows", { rows: rows.length })),
  } as const;
});
/** Inventory read model and caller-initiated transfer state transitions. */
export class Tokens extends Context.Service<Tokens>()("linkshu/Tokens", {
  make: makeTokens,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(Core.WalletInstances.layer),
  );
}

// --- Validation ---
export class SpentProofReport extends S.Class<SpentProofReport>(
  "SpentProofReport",
)({ proofId: D.ProofId, amount: D.Amount }) {}
export class ValidationReport extends S.Class<ValidationReport>(
  "ValidationReport",
)({
  checkedProofs: S.Int,
  markedSpent: S.Array(SpentProofReport),
  unavailableMints: S.Array(D.MintUrl),
}) {}
export class TransferCheckResult extends S.Class<TransferCheckResult>(
  "TransferCheckResult",
)({
  operationId: D.OperationId,
  status: S.Literals(["live", "spent", "unavailable"]),
}) {}
export class ClaimedTransferReport extends S.Class<ClaimedTransferReport>(
  "ClaimedTransferReport",
)({ operationId: D.OperationId, amount: D.Amount }) {}
export class IssuedClaimReport extends S.Class<IssuedClaimReport>(
  "IssuedClaimReport",
)({ claimed: S.Array(ClaimedTransferReport) }) {}
export class ProofStateSnapshot extends S.Class<ProofStateSnapshot>(
  "ProofStateSnapshot",
)({
  proofId: D.ProofId,
  state: S.Literals(["unspent", "pending", "spent", "unknown"]),
}) {}
const makeValidation = Effect.gen(function* () {
  const ctx = yield* Effect.all(Core.validationDeps);
  const { proofStore, operationStore, instances } = ctx;
  const { ins, setState, patchOp } = Core.makeTools(ctx, "validation");
  const askMint = (ps: ReadonlyArray<D.StoredProof>) => {
    const head = ps[0];
    return !head
      ? Effect.succeed<ReadonlyArray<Core.ProofStateEntry> | null>([])
      : Effect.flatMap(instances.get(head.mint, head.unit), (w) =>
          Core.checkProofStates(w, head.mint, ps.map(Core.toDomainProof)),
        ).pipe(Effect.catch(() => Effect.succeed(null)));
  };
  const markSpent = (
    ps: ReadonlyArray<D.StoredProof>,
    st: ReadonlyArray<Core.ProofStateEntry>,
    reason: string,
  ) => {
    const set = Core.spentSecrets(ps.map(Core.toDomainProof), st);
    const spent = ps.filter((p) => set.has(p.secret));
    return Effect.as(setState(spent, "spent", reason), spent);
  };
  const closeClaimed = (
    ops: ReadonlyArray<D.StoredOperation>,
    before: ReadonlyArray<D.StoredProof>,
    spent: ReadonlyArray<D.StoredProof>,
  ) =>
    Effect.gen(function* () {
      const ids = new Set(spent.map((p) => p.id));
      const claimed: ClaimedTransferReport[] = [];
      for (const op of ops) {
        if (
          op.kind !== "send" ||
          !["issued", "pending", "externalized"].includes(op.status)
        )
          continue;
        const out = Core.handedOutOf(before, op);
        if (out.length === 0 || !out.every((p) => ids.has(p.id))) continue;
        yield* patchOp(op, { status: "done" }, "claimed");
        claimed.push(
          new ClaimedTransferReport({
            operationId: op.id,
            amount: Core.amt(Core.totalAmount(out)),
          }),
        );
      }
      return claimed;
    });
  return {
    checkAll: Effect.gen(function* () {
      const ps = (yield* proofStore.loadUnspent).filter(
        (p) => p.state === "available",
      );
      const markedSpent: SpentProofReport[] = [];
      const unavailableMints: D.MintUrl[] = [];
      let checkedProofs = 0;
      for (const g of Core.byMintUnit(ps)) {
        const st = yield* askMint(g);
        if (!st) {
          if (g[0]) unavailableMints.push(g[0].mint);
          continue;
        }
        checkedProofs += g.filter(
          (_, i) => Core.answerAt(st, i) !== "unknown",
        ).length;
        const spent = yield* markSpent(g, st, "validation");
        markedSpent.push(
          ...spent.map(
            (p) => new SpentProofReport({ proofId: p.id, amount: p.amount }),
          ),
        );
      }
      return new ValidationReport({
        checkedProofs,
        markedSpent,
        unavailableMints,
      });
    }).pipe(ins("checkAll")),
    checkIssued: Effect.gen(function* () {
      const ps = yield* proofStore.loadUnspent;
      const ops = yield* operationStore.loadAll;
      const spent: D.StoredProof[] = [];
      for (const g of Core.byMintUnit(
        ps.filter((p) => p.state === "handedOut" || p.state === "externalized"),
      )) {
        const st = yield* askMint(g);
        if (st) spent.push(...(yield* markSpent(g, st, "claimed")));
      }
      return new IssuedClaimReport({
        claimed: yield* closeClaimed(ops, ps, spent),
      });
    }).pipe(ins("checkIssued")),
    checkTransfer: (
      operationId: D.OperationId,
    ): Effect.Effect<TransferCheckResult, D.OperationNotFound> =>
      Effect.gen(function* () {
        const op = (yield* operationStore.loadAll).find(
          (c) => c.id === operationId,
        );
        if (!op || !op.tokenText || !isTransfer(op))
          return yield* new D.OperationNotFound({ operationId });
        const res = (status: TransferCheckResult["status"]) =>
          new TransferCheckResult({ operationId, status });
        if (op.kind === "send") {
          const ps = yield* proofStore.findByOperation(operationId);
          const out = Core.handedOutOf(ps, op);
          if (out.length === 0)
            return res(
              op.status === "done" || op.status === "returned"
                ? "spent"
                : "unavailable",
            );
          const [g] = Core.byMintUnit(out);
          const st = g ? yield* askMint(g) : null;
          if (!g || !st) return res("unavailable");
          const spent = yield* markSpent(g, st, "check");
          if (spent.length === out.length) {
            yield* closeClaimed([op], ps, spent);
            return res("spent");
          }
          return g.every((_, i) => Core.answerAt(st, i) !== "unknown")
            ? res("live")
            : res("unavailable");
        }
        const w = yield* Effect.option(instances.get(op.mint, op.unit));
        const dec =
          w._tag === "Some"
            ? Core.decodeWithWallet(w.value, op.tokenText)
            : null;
        if (w._tag === "None" || !dec) return res("unavailable");
        const st = yield* Effect.option(
          Core.checkProofStates(w.value, op.mint, dec.proofs),
        );
        if (st._tag === "None") return res("unavailable");
        const ans = dec.proofs.map((_, i) => Core.answerAt(st.value, i));
        return ans.includes("unknown")
          ? res("unavailable")
          : res(ans.every((a) => a === "spent") ? "spent" : "live");
      }).pipe(ins("checkTransfer", { operationId })),
    inspectProofStates: Effect.gen(function* () {
      const ps = yield* proofStore.loadUnspent;
      const snaps = new Map(
        ps.map((p) => [
          p.id,
          new ProofStateSnapshot({ proofId: p.id, state: "unknown" }),
        ]),
      );
      yield* Effect.forEach(
        Core.byMintUnit(ps),
        (g) =>
          Effect.map(askMint(g), (st) => {
            if (!st) return;
            g.forEach((p, i) =>
              snaps.set(
                p.id,
                new ProofStateSnapshot({
                  proofId: p.id,
                  state: Core.answerAt(st, i),
                }),
              ),
            );
          }),
        { concurrency: 4, discard: true },
      );
      return [...snaps.values()] as const;
    }).pipe(ins("inspectProofStates")),
  } as const;
});
/** NUT-07 proof-state validation across available balance and handed-out sends. */
export class Validation extends Context.Service<Validation>()(
  "linkshu/Validation",
  { make: makeValidation },
) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(Core.WalletInstances.layer),
  );
}
