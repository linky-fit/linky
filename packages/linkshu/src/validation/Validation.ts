import { Context, Effect, Layer, Schema as S } from "effect";
import * as D from "../domain";
import * as Core from "../internal/core";
import * as Mints from "../mint/Mints";
import type { StoredOperation, StoredProof } from "../ports";
import { decodeTokenText } from "../token/codec";

export class SpentProofReport extends S.Class<SpentProofReport>(
  "SpentProofReport",
)({
  proofId: D.ProofId,
  amount: D.Amount,
}) {}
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
)({
  operationId: D.OperationId,
  amount: D.Amount,
}) {}
export class IssuedClaimReport extends S.Class<IssuedClaimReport>(
  "IssuedClaimReport",
)({
  claimed: S.Array(ClaimedTransferReport),
}) {}
export class ProofStateSnapshot extends S.Class<ProofStateSnapshot>(
  "ProofStateSnapshot",
)({
  proofId: D.ProofId,
  state: S.Literals(["unspent", "pending", "spent", "unknown"]),
}) {}
const byMint = (ps: ReadonlyArray<StoredProof>) => {
  const m = new Map<string, StoredProof[]>();
  for (const p of ps) {
    const k = `${p.mint}|${p.unit}`;
    m.set(k, [...(m.get(k) ?? []), p]);
  }
  return [...m.values()];
};
const handedOutOf = (ps: ReadonlyArray<StoredProof>, op: StoredOperation) =>
  ps.filter(
    (p) =>
      p.operationId === op.id &&
      (p.state === "handedOut" || p.state === "externalized"),
  );
const makeValidation = Effect.gen(function* () {
  const ctx = yield* Effect.all(Mints.validationDeps);
  const { proofStore, operationStore, instances, inspector } = ctx;
  const askMint = (ps: ReadonlyArray<StoredProof>) => {
    const head = ps[0];
    if (!head)
      return Effect.succeed<ReadonlyArray<Core.ProofStateEntry> | null>([]);
    return Effect.flatMap(instances.get(head.mint, head.unit), (w) =>
      Core.checkProofStates(w, head.mint, ps.map(Core.toDomainProof)),
    ).pipe(Effect.catch(() => Effect.succeed(null)));
  };
  const markSpent = (
    ps: ReadonlyArray<StoredProof>,
    st: ReadonlyArray<Core.ProofStateEntry>,
    reason: string,
  ) => {
    const set = Core.spentSecrets(ps.map(Core.toDomainProof), st);
    const spent = ps.filter((p) => set.has(p.secret));
    return Effect.as(Core.setProofState(ctx, spent, "spent", reason), spent);
  };
  const closeClaimed = (
    ops: ReadonlyArray<StoredOperation>,
    before: ReadonlyArray<StoredProof>,
    spent: ReadonlyArray<StoredProof>,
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
        const out = handedOutOf(before, op);
        if (out.length === 0 || !out.every((p) => ids.has(p.id))) continue;
        yield* Core.patchOperation(ctx, op, { status: "done" }, "claimed");
        claimed.push(
          new ClaimedTransferReport({
            operationId: op.id,
            amount: Core.amountOf(out),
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
      for (const g of byMint(ps)) {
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
    }).pipe(Core.inspectOperation(inspector, "validation.checkAll", {})),
    checkIssued: Effect.gen(function* () {
      const ps = yield* proofStore.loadUnspent;
      const ops = yield* operationStore.loadAll;
      const spent: StoredProof[] = [];
      for (const g of byMint(
        ps.filter((p) => p.state === "handedOut" || p.state === "externalized"),
      )) {
        const st = yield* askMint(g);
        if (st) spent.push(...(yield* markSpent(g, st, "claimed")));
      }
      return new IssuedClaimReport({
        claimed: yield* closeClaimed(ops, ps, spent),
      });
    }).pipe(Core.inspectOperation(inspector, "validation.checkIssued", {})),
    checkTransfer: (
      operationId: D.OperationId,
    ): Effect.Effect<TransferCheckResult, D.OperationNotFound> =>
      Effect.gen(function* () {
        const op = (yield* operationStore.loadAll).find(
          (c) => c.id === operationId,
        );
        if (
          !op ||
          !op.tokenText ||
          (op.kind !== "send" && op.kind !== "receive")
        )
          return yield* new D.OperationNotFound({ operationId });
        const res = (status: TransferCheckResult["status"]) =>
          new TransferCheckResult({ operationId, status });
        if (op.kind === "send") {
          const ps = yield* proofStore.findByOperation(operationId);
          const out = handedOutOf(ps, op);
          if (out.length === 0)
            return res(
              op.status === "done" || op.status === "returned"
                ? "spent"
                : "unavailable",
            );
          const [g] = byMint(out);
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
        if (w._tag === "None") return res("unavailable");
        const dec =
          decodeTokenText(
            op.tokenText,
            w.value.keyChain.getKeysets().map((k) => k.id),
          ) ?? decodeTokenText(op.tokenText);
        if (!dec) return res("unavailable");
        const st = yield* Effect.option(
          Core.checkProofStates(w.value, op.mint, dec.proofs),
        );
        if (st._tag === "None") return res("unavailable");
        const ans = dec.proofs.map((_, i) => Core.answerAt(st.value, i));
        return ans.includes("unknown")
          ? res("unavailable")
          : res(ans.every((a) => a === "spent") ? "spent" : "live");
      }).pipe(
        Core.inspectOperation(inspector, "validation.checkTransfer", {
          operationId,
        }),
      ),
    inspectProofStates: Effect.gen(function* () {
      const ps = yield* proofStore.loadUnspent;
      const snaps = new Map(
        ps.map((p) => [
          p.id,
          new ProofStateSnapshot({ proofId: p.id, state: "unknown" }),
        ]),
      );
      yield* Effect.forEach(
        byMint(ps),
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
    }).pipe(
      Core.inspectOperation(inspector, "validation.inspectProofStates", {}),
    ),
  } as const;
});
/** NUT-07 proof-state validation across available balance and handed-out sends. */
export class Validation extends Context.Service<Validation>()(
  "linkshu/Validation",
  { make: makeValidation },
) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(Mints.WalletInstances.layer),
  );
}
