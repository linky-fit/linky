import * as Ev from "@evolu/common";
import type * as LF from "@evolu/common/local-first";
import { Clock, Effect as E } from "effect";
import * as C from "../core";
import type { KeyValueStorage } from "../evolu/linkyEvolu";
import * as M from "../model";

export type ToySchema = {
  readonly shardPointer: C.ShardPointerColumns;
  readonly setting: { readonly id: string; readonly value: string };
  readonly note: {
    readonly id: string;
    readonly title: string;
    readonly body: string | null;
  };
  readonly chat: { readonly id: string; readonly text: string };
};
const rot = (maxMutations: number, cooldownMs: number) => ({
  maxBytes: 1_000,
  maxMutations,
  cooldownMs,
});
export const toyScopes = {
  meta: C.appScope(["shardPointer", "setting"]),
  notes: C.shardScope({
    tables: ["note"],
    rotation: rot(3, 1_000),
    forget: "never",
  }),
  chats: C.shardScope({
    tables: ["chat"],
    rotation: rot(2, 0),
    forget: { keepNewest: 2 },
  }),
};
const toyCols: C.TableColumns<ToySchema> = {
  shardPointer: ["id", "scope", "index", "rotatedAtMs"],
  setting: ["id", "value"],
  note: ["id", "title", "body"],
  chat: ["id", "text"],
};
type ToyOpts = { readonly holdSync?: boolean } & Pick<
  C.ShardStoreOptions<ToySchema, typeof toyScopes>,
  "holdWritesUntilHydrated" | "retention" | "onTrace"
>;
export const testAppOwner = (seed = 1): Ev.AppOwner =>
  Ev.createAppOwner(Ev.OwnerSecret.orThrow(new Uint8Array(32).fill(seed)));
export const toyStore = (
  appOwner = testAppOwner(),
  { holdSync, ...opts }: ToyOpts = {},
) => {
  const hs = holdSync === undefined ? {} : { holdSync };
  const db = C.makeInMemoryShardDb<ToySchema>(toyCols, hs);
  const store = C.createShardStore<ToySchema, typeof toyScopes>({
    db,
    appOwner,
    scopes: toyScopes,
    ...opts,
  });
  return { db, store, appOwner };
};
export const linkyStore = (appOwner = testAppOwner()) => {
  const db = C.makeInMemoryShardDb<M.LinkyDbSchema>(M.linkyTableColumns);
  return { db, store: M.createLinkyStore(db, appOwner), appOwner };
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
const m1 = Ev.Millis.orThrow(1);
export const testTransportId = Ev.createIdFromString<"SyncTransport">("t");
const doneRoute: LF.SyncRoute = {
  type: "Complete",
  transportId: testTransportId,
  completeAt: m1,
  lastSentAt: m1,
  lastReceivedAt: null,
};
export const syncStateOf = (
  name: Ev.Name,
  owners: ReadonlyArray<Ev.OwnerId>,
  route: LF.SyncRoute = doneRoute,
): LF.SyncState => {
  const ws = owners.map((ownerId) => ({
    type: "Writable" as const,
    ownerId,
    routes: [route],
  }));
  return { transports: [], tenants: [{ type: "Active", name, owners: ws }] };
};

let nowMs = 0;
const ns = () => BigInt(nowMs) * 1_000_000n;
const clock: Clock.Clock = {
  currentTimeMillis: E.sync(() => nowMs),
  currentTimeNanos: E.sync(ns),
  monotonicTimeNanos: E.sync(ns),
  currentTimeMillisUnsafe: () => nowMs,
  currentTimeNanosUnsafe: ns,
  monotonicTimeNanosUnsafe: ns,
  sleep: () => E.void,
};
export const run = <A, Err>(e: E.Effect<A, Err>): A =>
  E.runSync(E.provideService(e, Clock.Clock, clock));
export const tick = (ms: number): void => void (nowMs += ms);
export const runNow = <A, Err>(e: E.Effect<A, Err>): A => E.runSync(e);
export const runP = <A, Err>(e: E.Effect<A, Err>): Promise<A> =>
  E.runPromise(e);
export const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
