import { Context, Effect, Layer, Ref, Result, Schema as S } from "effect";
import * as D from "./domain";
import * as Core from "./internal/core";
import * as Flows from "./internal/flows";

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
export const ReceiveError = Flows.ReceiveErrorSchema;
export type ReceiveError = Flows.ReceiveErrorType;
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
const defRes = (
  d: Flows.DeferredOp,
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
  const ctx: Flows.ReceiveContext = yield* Core.walletDeps;
  const { ins, patchOp } = Core.makeTools(ctx, "receive");
  const keyed = (o: ReceiveUnlockOptions): Flows.ReceiveContext => ({
    ...ctx,
    unlockingKey: o.unlockingKey ?? null,
  });
  const closeAs = (d: Flows.DeferredOp, patch: D.OperationPatch) =>
    Effect.flatMap(ctx.operationStore.loadAll, (ops) => {
      const cur = ops.find((o) => o.id === d.id && Flows.isPendDef(o));
      return cur ? patchOp(cur, patch, Flows.DEF_REASON) : Effect.void;
    }).pipe(
      Flows.withReceiveLock(ctx.kv, d),
      Effect.as(defRes(d, "closed")),
      Effect.catchTag("CounterLockTimeout", () =>
        Effect.succeed(defRes(d, "pending")),
      ),
    );
  const resumeOne = (kCtx: Flows.ReceiveContext, d: Flows.DeferredOp) =>
    Effect.gen(function* () {
      const recorded = yield* Ref.make(false);
      const res = yield* Effect.result(
        Flows.receiveFrom(kCtx, d.tokenText, {
          _tag: "deferred",
          deferral: d,
          recorded,
        }).pipe(
          Effect.map((r) => defRes(d, "received", new ReceiveReceipt(r))),
          Effect.catchTag("ReceiveDeferred", () =>
            Effect.succeed(defRes(d, "pending")),
          ),
          ins("resume", { mint: d.mint, operationId: d.id }, redactDef),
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
        return yield* closeAs(d, {
          status: "failed",
          error: Flows.encRecvErr(err),
        });
      return defRes(d, "pending");
    });
  return {
    receive: (draft: ReceiveDraft, opts: ReceiveUnlockOptions = {}) =>
      Effect.map(
        Flows.receiveFrom(keyed(opts), draft.text, {
          _tag: "fresh",
          automatic: draft.automatic,
        }),
        (r) => new ReceiveReceipt(r),
      ).pipe(ins("receive", {}, Core.redactReceipt)),
    resumeDeferred: (
      opts: ReceiveUnlockOptions = {},
    ): Effect.Effect<ReadonlyArray<DeferredReceiveResult>> =>
      Effect.gen(function* () {
        const kCtx = keyed(opts);
        const defs = (yield* ctx.operationStore.loadAll).filter(
          Flows.isPendDef,
        );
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
      }).pipe(ins("resumeDeferred", {}, (rs) => rs.map(redactDef))),
  } as const;
});
/** Receives Cashu tokens with deterministic re-signing, dedup, and deferred retry. */
export class Receive extends Context.Service<Receive>()("linkshu/Receive", {
  make: makeReceive,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(Core.WalletInstances.layer),
  );
}
