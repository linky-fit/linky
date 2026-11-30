import { Context, Effect, Layer, Option } from "effect";
import type { UnixSeconds, WrapId } from "../domain/primitives";

export interface HandledWrapStoreService {
  /** Whether the wrap was recorded as handled. */
  readonly has: (wrapId: WrapId) => Effect.Effect<boolean>;
  /** Records a handled wrap, dated by its `created_at` clamped to now. */
  readonly record: (
    wrapId: WrapId,
    createdAt: UnixSeconds,
  ) => Effect.Effect<void>;
  /**
   * The inbox no longer fetches wraps dated before `since`: the store may
   * forget them, and must keep every later one.
   */
  readonly forgetBefore: (since: UnixSeconds) => Effect.Effect<void>;
}

const none: HandledWrapStoreService = {
  has: () => Effect.succeed(false),
  record: () => Effect.void,
  forgetBefore: () => Effect.void,
};

const makeInMemory = (): HandledWrapStoreService => {
  const dated = new Map<WrapId, UnixSeconds>();
  return {
    has: (wrapId) => Effect.sync(() => dated.has(wrapId)),
    record: (wrapId, createdAt) =>
      Effect.sync(() => {
        dated.set(wrapId, createdAt);
      }),
    forgetBefore: (since) =>
      Effect.sync(() => {
        for (const [wrapId, createdAt] of dated)
          if (createdAt < since) dated.delete(wrapId);
      }),
  };
};

/**
 * Optional storage port of the wrap inbox: the gift wraps this device has
 * handled for good, so a backfill skips them before decrypting. Without it
 * the inbox unwraps every wrap of every backfill.
 */
export class HandledWrapStore extends Context.Service<
  HandledWrapStore,
  HandledWrapStoreService
>()("linkstr/HandledWrapStore") {
  /** Non-durable; for tests and for a runtime that only stops and starts its inbox. */
  static readonly inMemory: Layer.Layer<HandledWrapStore> = Layer.sync(
    HandledWrapStore,
    makeInMemory,
  );

  /** The provided store, or one that holds nothing. */
  static readonly orNone: Effect.Effect<HandledWrapStoreService> = Effect.map(
    Effect.serviceOption(HandledWrapStore),
    Option.getOrElse(() => none),
  );
}
