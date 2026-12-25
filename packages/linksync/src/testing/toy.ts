import type { AppOwner } from "@evolu/common";
import { createAppOwner, OwnerSecret } from "@evolu/common";
import { Clock, Effect } from "effect";
import {
  appScope,
  createShardStore,
  makeInMemoryShardDb,
  shardScope,
  type ShardPointerColumns,
  type ShardStoreOptions,
} from "../core";

/** A schema with no Linky in it, for testing the shard rules alone. */
export type ToySchema = {
  readonly shardPointer: ShardPointerColumns;
  readonly setting: { readonly id: string; readonly value: string };
  readonly note: {
    readonly id: string;
    readonly title: string;
    readonly body: string | null;
  };
  readonly chat: { readonly id: string; readonly text: string };
};

export const toyScopes = {
  meta: appScope(["shardPointer", "setting"]),
  notes: shardScope({
    tables: ["note"],
    rotation: {
      maxBytes: 1_000,
      maxMutations: 3,
      cooldownMs: 1_000,
      burstBytes: 2_000,
    },
    forget: "never",
  }),
  chats: shardScope({
    tables: ["chat"],
    rotation: { maxBytes: 1_000, maxMutations: 2, cooldownMs: 0 },
    forget: { keepNewest: 2 },
  }),
};

export const testAppOwner = (seed = 1): AppOwner =>
  createAppOwner(OwnerSecret.orThrow(new Uint8Array(32).fill(seed)));

export const toyStore = (
  appOwner = testAppOwner(),
  {
    holdSync,
    ...storeOptions
  }: { readonly holdSync?: boolean } & Pick<
    ShardStoreOptions<ToySchema, typeof toyScopes>,
    "holdWritesUntilHydrated" | "retention" | "backgroundSubscribe" | "onTrace"
  > = {},
) => {
  const db = makeInMemoryShardDb<ToySchema>(
    {
      shardPointer: ["id", "scope", "index", "rotatedAtMs"],
      setting: ["id", "value"],
      note: ["id", "title", "body"],
      chat: ["id", "text"],
    },
    holdSync === undefined ? {} : { holdSync },
  );
  const store = createShardStore<ToySchema, typeof toyScopes>({
    db,
    appOwner,
    scopes: toyScopes,
    ...storeOptions,
  });
  return { db, store, appOwner };
};

const manualClock = () => {
  let nowMs = 0;
  const nowNanos = () => BigInt(nowMs) * 1_000_000n;
  const clock: Clock.Clock = {
    currentTimeMillis: Effect.sync(() => nowMs),
    currentTimeNanos: Effect.sync(nowNanos),
    monotonicTimeNanos: Effect.sync(nowNanos),
    currentTimeMillisUnsafe: () => nowMs,
    currentTimeNanosUnsafe: nowNanos,
    monotonicTimeNanosUnsafe: nowNanos,
    sleep: () => Effect.void,
  };
  return {
    clock,
    advance: (millis: number) => {
      nowMs += millis;
    },
  };
};

const testClock = manualClock();

/** Runs under a manual clock that only `tick` advances. */
export const run = <A, E>(effect: Effect.Effect<A, E>): A =>
  Effect.runSync(Effect.provideService(effect, Clock.Clock, testClock.clock));

export const tick = (millis: number): void => {
  testClock.advance(millis);
};
