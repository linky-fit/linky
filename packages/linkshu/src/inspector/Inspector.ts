import {
  Context,
  Effect,
  Layer,
  Option,
  Queue,
  Schema as S,
  Stream,
  type Cause,
} from "effect";
import * as D from "../domain";
import { OperationKind, OperationStatus, ProofState } from "../ports";

export class OperationSucceeded extends S.TaggedClass<OperationSucceeded>()(
  "OperationSucceeded",
  {
    name: S.String,
    params: S.Unknown,
    result: S.Unknown,
  },
) {}
export class OperationFailed extends S.TaggedClass<OperationFailed>()(
  "OperationFailed",
  {
    name: S.String,
    params: S.Unknown,
    error: S.Unknown,
  },
) {}
export class ProofsChanged extends S.TaggedClass<ProofsChanged>()(
  "ProofsChanged",
  {
    mint: D.MintUrl,
    count: S.Int,
    amount: D.NonNegativeAmount,
    from: S.NullOr(ProofState),
    to: ProofState,
    operationId: S.NullOr(D.OperationId),
    reason: S.String,
  },
) {}
export class OperationChanged extends S.TaggedClass<OperationChanged>()(
  "OperationChanged",
  {
    operationId: D.OperationId,
    kind: OperationKind,
    from: S.NullOr(OperationStatus),
    to: OperationStatus,
    reason: S.String,
  },
) {}
export class CounterAdvanced extends S.TaggedClass<CounterAdvanced>()(
  "CounterAdvanced",
  {
    mint: D.MintUrl,
    unit: D.CurrencyUnit,
    keysetId: D.KeysetId,
    from: D.DeterministicCounter,
    to: D.DeterministicCounter,
    reason: S.Literals(["used", "collision-recovery", "restore"]),
  },
) {}
export class QuoteStateChanged extends S.TaggedClass<QuoteStateChanged>()(
  "QuoteStateChanged",
  {
    flow: S.Literals(["topup", "autoswap", "melt"]),
    quoteId: D.QuoteId,
    mint: D.MintUrl,
    state: S.String,
    via: S.optional(S.Literals(["poll", "subscription"])),
  },
) {}
export class LightningFeeProbed extends S.TaggedClass<LightningFeeProbed>()(
  "LightningFeeProbed",
  {
    mint: D.MintUrl,
    probeMint: D.MintUrl,
    meltQuoteId: D.QuoteId,
    mintQuoteId: D.QuoteId,
    amount: D.Amount,
    feeReserve: D.NonNegativeAmount,
    percent: S.Number,
  },
) {}
export const LinkshuInspectorEvent = S.Union([
  OperationSucceeded,
  OperationFailed,
  ProofsChanged,
  OperationChanged,
  CounterAdvanced,
  QuoteStateChanged,
  LightningFeeProbed,
]);
export type LinkshuInspectorEvent = typeof LinkshuInspectorEvent.Type;
export interface InspectorService {
  readonly emit: (build: () => LinkshuInspectorEvent) => void;
  readonly events: Stream.Stream<LinkshuInspectorEvent>;
}
const noop: InspectorService = { emit: () => {}, events: Stream.empty };
/** Optional diagnostics bus; services default to `Inspector.orNoop`. */
export class Inspector extends Context.Service<Inspector, InspectorService>()(
  "linkshu/Inspector",
) {
  static readonly live: Layer.Layer<Inspector> = Layer.effect(
    Inspector,
    Effect.map(
      Effect.acquireRelease(
        Queue.sliding<LinkshuInspectorEvent, Cause.Done>(1024),
        (q) => Effect.andThen(Queue.end(q), Queue.shutdown(q)),
      ),
      (q) => ({
        emit: (build) => {
          try {
            Queue.offerUnsafe(q, build());
          } catch (error) {
            console.warn("linkshu inspector emission failed", error);
          }
        },
        events: Stream.fromQueue(q),
      }),
    ),
  );
  static readonly disabled: Layer.Layer<Inspector> = Layer.succeed(
    Inspector,
    noop,
  );
  static readonly orNoop: Effect.Effect<InspectorService> = Effect.map(
    Effect.serviceOption(Inspector),
    Option.getOrElse(() => noop),
  );
}
