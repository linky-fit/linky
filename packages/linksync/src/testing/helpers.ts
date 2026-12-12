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
import type { KeyValueStorage } from "../evolu/linkyEvolu";
import {
  createLinkyStore,
  linkyTableColumns,
  type LinkyDbSchema,
} from "../model";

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
    rotation: { maxBytes: 1_000, maxMutations: 3, cooldownMs: 1_000 },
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
    ...opts
  }: { readonly holdSync?: boolean } & Pick<
    ShardStoreOptions<ToySchema, typeof toyScopes>,
    "holdWritesUntilHydrated" | "retention" | "onTrace"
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
  return {
    db,
    store: createShardStore<ToySchema, typeof toyScopes>({
      db,
      appOwner,
      scopes: toyScopes,
      ...opts,
    }),
    appOwner,
  };
};

export const linkyStore = (appOwner = testAppOwner()) => {
  const db = makeInMemoryShardDb<LinkyDbSchema>(linkyTableColumns);
  return { db, store: createLinkyStore(db, appOwner), appOwner };
};

export const memoryKeyValueStorage = (
  initial: Record<string, string> = {},
): KeyValueStorage & { readonly items: Map<string, string> } => {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => void items.set(k, v),
    removeItem: (k) => void items.delete(k),
  };
};

let nowMs = 0;
const nowNanos = () => BigInt(nowMs) * 1_000_000n;
const testClock: Clock.Clock = {
  currentTimeMillis: Effect.sync(() => nowMs),
  currentTimeNanos: Effect.sync(nowNanos),
  monotonicTimeNanos: Effect.sync(nowNanos),
  currentTimeMillisUnsafe: () => nowMs,
  currentTimeNanosUnsafe: nowNanos,
  monotonicTimeNanosUnsafe: nowNanos,
  sleep: () => Effect.void,
};

export const run = <A, E>(effect: Effect.Effect<A, E>): A =>
  Effect.runSync(Effect.provideService(effect, Clock.Clock, testClock));
export const tick = (ms: number): void => {
  nowMs += ms;
};
export const runNow = <A, E>(effect: Effect.Effect<A, E>): A =>
  Effect.runSync(effect);
