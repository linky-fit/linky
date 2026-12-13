import * as Ev from "@evolu/common";
import type { ProtocolQuotaError } from "@evolu/common/local-first";
import { Effect as E, Option, Schema } from "effect";
import * as C from "../core";
import { listen, noop } from "../core/db";
import * as M from "../model";
import * as ED from "./evoluShardDb";

export type { LinkyEvolu } from "./evoluShardDb";
export type EvoluRun = Ev.Run<Ev.EvoluDeps>;
type RO<T> = ReadonlyArray<T>;
type EvFn = (e: LinkyEvoluEvent) => void;
type DelSub = (fn: (ownerId: Ev.OwnerId) => void) => () => void;
type SyncStore = Ev.ReadonlyStore<Ev.SyncState | null>;

export interface KeyValueStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
  readonly removeItem: (key: string) => void;
}
const readJson = <A, I>(
  kv: KeyValueStorage,
  k: string,
  s: Schema.Codec<A, I>,
  fb: A,
): A => {
  try {
    const raw = kv.getItem(k);
    if (!raw) return fb;
    const dec = Schema.decodeUnknownOption(s)(JSON.parse(raw));
    return Option.getOrElse(dec, () => fb);
  } catch {
    return fb;
  }
};
const writeJson = (kv: KeyValueStorage, k: string, v: unknown): void => {
  try {
    kv.setItem(k, JSON.stringify(v));
  } catch {
    // ignore
  }
};

export class InvalidAppMnemonic extends Error {
  override readonly name = "InvalidAppMnemonic";
  constructor() {
    super("Stored account key is invalid; refusing to open another database");
  }
}
export class EvoluDatabaseRefusedError extends Error {
  override readonly name = "EvoluDatabaseRefusedError";
  readonly evoluError: Ev.EvoluError;
  constructor(evoluError: Ev.EvoluError) {
    super(evoluError.type, { cause: evoluError });
    this.evoluError = evoluError;
  }
}
export class DeviceStorageUnavailableError extends Error {
  override readonly name = "DeviceStorageUnavailableError";
  constructor() {
    super("Device storage is unavailable");
  }
}
export type EvoluOpenFailureReason =
  | "otherTab"
  | "storageUnavailable"
  | "other";
export const classifyEvoluOpenError = (
  err: unknown,
): EvoluOpenFailureReason => {
  if (err instanceof DeviceStorageUnavailableError) return "storageUnavailable";
  if (err instanceof EvoluDatabaseRefusedError) {
    const t = err.evoluError.type;
    if (t === "DatabaseHeldError" || t === "OtherBuildRunningError")
      return "otherTab";
  }
  return "other";
};

export type LinkyEvoluEvent =
  | {
      readonly _tag: "OwnerSyncFailed";
      readonly ownerId: Ev.OwnerId;
      readonly error: string;
    }
  | {
      readonly _tag: "ShardRotated";
      readonly rotation: C.ShardRotation<M.LinkyScope>;
      readonly owner: Ev.OwnerId;
    }
  | {
      readonly _tag: "ShardsSubscribed";
      readonly reason: "boot" | "rotation" | "background";
      readonly owners: RO<Ev.OwnerId>;
    }
  | { readonly _tag: "AccountHydrated"; readonly owners: RO<Ev.OwnerId> }
  | { readonly _tag: "OwnerDeleted"; readonly ownerId: Ev.OwnerId }
  | { readonly _tag: "WriteFailed"; readonly write: ED.FailedWrite }
  | { readonly _tag: "WriteApplied"; readonly write: ED.AppliedWrite }
  | { readonly _tag: "ReadSlow"; readonly read: ED.SlowRead }
  | {
      readonly _tag: "ShardPointersRepaired";
      readonly repairs: RO<{
        readonly repair: C.PointerRepair<M.LinkyScope>;
        readonly owner: Ev.OwnerId;
      }>;
    }
  | { readonly _tag: "ShardPointerRepairFailed"; readonly error: unknown }
  | { readonly _tag: "Trace"; readonly trace: C.StoreTrace | ED.EvoluDbTrace }
  | {
      readonly _tag: "UserRelaysMigrated";
      readonly legacyServerUrls: RO<string>;
      readonly defaultsRemoved: boolean;
      readonly isExistingInstall: boolean;
    };

const kSrv = (s: string) => `linky.evoluServers.${s}`;
const [USER_K, LEGACY_K, REMOVED_K, DIS_K] = [
  kSrv("user.v1"),
  kSrv("v1"),
  kSrv("defaultRemoved.v1"),
  kSrv("disabled.v1"),
];
const LEGACY_DEFAULTS = ["wss://evolu.linky.fit", "wss://free.evoluhq.com"];
const UrlList = Schema.Array(Schema.String);
const lc = (s: string) => s.toLowerCase();

export const normalizeEvoluRelayUrl = (
  value: string | null | undefined,
): string | null => {
  const raw = (value ?? "").trim().replace(/\/+$/, "");
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "wss:" && u.protocol !== "ws:") return null;
    const p = u.pathname.replace(/\/+$/, "");
    return `${u.origin}${p === "/" ? "" : p}`.replace(/\/+$/, "");
  } catch {
    return null;
  }
};
const normList = (urls: RO<string>): RO<string> => {
  const m = new Map<string, string>();
  for (const raw of urls) {
    const u = normalizeEvoluRelayUrl(raw);
    if (u) m.set(lc(u), u);
  }
  return [...m.values()];
};

export interface EvoluRelaySettings {
  readonly configuredUrls: () => RO<string>;
  readonly disabledUrls: () => RO<string>;
  readonly activeUrls: () => RO<string>;
  readonly isRecommended: (url: string) => boolean;
  readonly setUrls: (urls: RO<string>) => void;
  readonly setDisabled: (url: string, disabled: boolean) => void;
}
export const makeEvoluRelaySettings = (
  kv: KeyValueStorage,
  o: {
    readonly envDefaults: RO<string>;
    readonly recommended: RO<string>;
    readonly hasStoredAccount: boolean;
    readonly onEvent?: EvFn;
  },
): EvoluRelaySettings => {
  const rec = normList(o.envDefaults.length ? o.envDefaults : o.recommended);
  const recSet = new Set(rec.map(lc));
  const isRecommended = (u: string) => recSet.has(lc(u));
  const disabledUrls = () => normList(readJson(kv, DIS_K, UrlList, []));
  const configuredUrls = () =>
    normList([...rec, ...readJson(kv, USER_K, UrlList, [])]);
  const setUrls = (urls: RO<string>) =>
    writeJson(
      kv,
      USER_K,
      normList(urls).filter((u) => !isRecommended(u)),
    );
  if (kv.getItem(USER_K) === null) {
    const legacyServerUrls = readJson(kv, LEGACY_K, UrlList, []);
    const defaultsRemoved = readJson(kv, REMOVED_K, Schema.Boolean, false);
    const isExistingInstall =
      kv.getItem(LEGACY_K) !== null || o.hasStoredAccount;
    const defs = o.envDefaults.length ? o.envDefaults : LEGACY_DEFAULTS;
    const mig =
      isExistingInstall && !defaultsRemoved
        ? [...defs, ...legacyServerUrls]
        : legacyServerUrls;
    setUrls(mig);
    o.onEvent?.({
      _tag: "UserRelaysMigrated",
      legacyServerUrls,
      defaultsRemoved,
      isExistingInstall,
    });
  }
  return {
    configuredUrls,
    disabledUrls,
    activeUrls: () => {
      const dis = new Set(disabledUrls().map(lc));
      return configuredUrls().filter((u) => !dis.has(lc(u)));
    },
    isRecommended,
    setUrls,
    setDisabled: (url, disabled) => {
      const norm = normalizeEvoluRelayUrl(url);
      if (!norm) return;
      const cur = disabledUrls();
      const next = disabled
        ? [...cur, norm]
        : cur.filter((u) => lc(u) !== lc(norm));
      writeJson(kv, DIS_K, normList(next));
    },
  };
};

const hKey = (id: Ev.OwnerId) => `linky.shards.awaitingFirstHydration.${id}`;
export const markAwaitingFirstHydration = (
  kv: KeyValueStorage,
  mnemonic: string,
): void => {
  const owner = C.appOwnerFromMnemonic(mnemonic);
  if (!owner) return;
  const rnd = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  kv.setItem(hKey(owner.id), globalThis.crypto?.randomUUID?.() ?? rnd);
};
export const isAwaitingFirstHydration = (
  kv: KeyValueStorage,
  id: Ev.OwnerId,
): boolean => Boolean(kv.getItem(hKey(id)));

export const createAccountStore = (
  db: C.ShardDb<M.LinkyDbSchema>,
  appOwner: ED.LinkyEvolu["appOwner"],
  o: {
    readonly kv: KeyValueStorage;
    readonly scopes?: M.LinkyScopes;
    readonly retention?: C.ShardRetention;
    readonly hasEvoluRelay: boolean;
    readonly memoryOnly?: boolean;
    readonly backgroundSubscribe?: C.BackgroundSubscribeBatch;
    readonly onTrace?: (trace: C.StoreTrace) => void;
  },
): M.LinkyStore => {
  const { kv, hasEvoluRelay, memoryOnly = false, retention, ...rest } = o;
  const key = hKey(appOwner.id);
  const marker = kv.getItem(key);
  const awaiting = Boolean(marker);
  const effDb: C.ShardDb<M.LinkyDbSchema> = hasEvoluRelay
    ? db
    : { ...db, isOwnerSynced: () => !awaiting, subscribeOwnerSync: () => noop };
  const store = M.createLinkyStore(effDb, appOwner, {
    ...rest,
    ...(!memoryOnly && retention !== undefined && { retention }),
    holdWritesUntilHydrated: awaiting || (memoryOnly && hasEvoluRelay),
  });
  if (awaiting && !memoryOnly)
    store.subscribeHydration(
      () => kv.getItem(key) === marker && kv.removeItem(key),
    );
  return store;
};

export const generateDbNameFromMnemonic = (
  mnemonic: string | null,
): Ev.Name => {
  if (!mnemonic) return Ev.Name.orThrow("linky-anon");
  let h = 0;
  for (let i = 0; i < mnemonic.length; i++)
    h = ((h << 5) - h + mnemonic.charCodeAt(i)) | 0;
  const hex = Math.abs(h).toString(16).padStart(8, "0").slice(0, 8);
  return Ev.Name.orThrow(`linky-${hex}`);
};
const appName = Ev.AppName.orThrow("linky");
const readinessQuery = Ev.createQueryBuilder(ED.LinkyEvoluSchema)((db) =>
  db.selectFrom("shardPointer").select("id").limit(1),
);
export const toEvoluTransports = (
  urls: RO<string>,
): RO<Ev.OwnerWebSocketTransport> => {
  const m = new Map<Ev.WebSocketUrl, Ev.OwnerWebSocketTransport>();
  for (const u of urls) {
    const p = Ev.WebSocketUrlFromString.fromUnknown(u);
    if (p.ok) m.set(p.value, { type: "WebSocket", url: p.value });
  }
  return [...m.values()];
};
const deferDispose = (run: EvoluRun, res: AsyncDisposable) => {
  if ("defer" in run && typeof run.defer === "function")
    try {
      run.defer(() => res[Symbol.asyncDispose]());
    } catch {
      void Promise.resolve(res[Symbol.asyncDispose]()).catch(noop);
    }
};

export const openLinkyEvolu = async (
  run: EvoluRun,
  o: {
    readonly mnemonic: string | null;
    readonly relayUrls: RO<string>;
    readonly memoryOnly: boolean;
    readonly onDatabaseDeleted?: () => void;
    readonly onOwnerDeleted?: (ownerId: Ev.OwnerId) => void;
  },
): Promise<ED.LinkyEvolu> => {
  if (
    !o.memoryOnly &&
    (await run.deps.getDevicePersistence()) === "NotPersisted"
  )
    throw new DeviceStorageUnavailableError();
  const base = {
    appName,
    indexes: ED.linkyIndexes,
    transports: toEvoluTransports(o.relayUrls),
    ...(o.onOwnerDeleted && { onOwnerDeleted: o.onOwnerDeleted }),
  };
  if (o.mnemonic !== null || o.memoryOnly) {
    const appOwner =
      o.mnemonic !== null
        ? C.appOwnerFromMnemonic(o.mnemonic)
        : Ev.createAppOwner(Ev.createOwnerSecret(run.deps));
    if (!appOwner) throw new InvalidAppMnemonic();
    const cfg = {
      ...base,
      ...(o.mnemonic !== null && {
        evolu7Name: generateDbNameFromMnemonic(o.mnemonic),
      }),
      appOwner,
      memoryOnly: o.memoryOnly,
      ...(o.onDatabaseDeleted && { onDatabaseDeleted: o.onDatabaseDeleted }),
    };
    const evolu = await run.ok(Ev.createEvolu(ED.LinkyEvoluSchema, cfg));
    deferDispose(run, evolu);
    return evolu;
  }
  const app = await run.orThrow(
    Ev.createEvoluApp(ED.LinkyEvoluSchema, {
      ...base,
      evolu7Name: generateDbNameFromMnemonic(null),
      auth: { type: "InstantStart" },
      createFirstAppOwner: true,
    }),
  );
  deferDispose(run, app);
  const cur = app.current.get();
  if (!cur) throw new Error("Evolu opened no app owner");
  const onDel = o.onDatabaseDeleted;
  if (onDel)
    app.current.subscribe(
      () => app.current.get()?.evolu !== cur.evolu && onDel(),
    );
  return cur.evolu;
};

export const awaitDatabaseReady = (
  evolu: Pick<ED.LinkyEvolu, "loadQuery">,
  evoluError: Ev.ReadonlyStore<Ev.EvoluError | null>,
): Promise<void> =>
  new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      unsub();
      fn();
    };
    const check = () => {
      const err = evoluError.get();
      if (err) finish(() => reject(new EvoluDatabaseRefusedError(err)));
    };
    const unsub = evoluError.subscribe(check);
    check();
    if (!done)
      void evolu.loadQuery(readinessQuery, { cache: false }).then(
        () => finish(resolve),
        (e: unknown) => {
          const ref = evoluError.get();
          const err = ref
            ? new EvoluDatabaseRefusedError(ref)
            : e instanceof Error
              ? e
              : new Error(String(e));
          finish(() => reject(err));
        },
      );
  });

export const syncStateQuotaErrors = (
  state: Ev.SyncState | null,
  name: string,
): RO<{ readonly ownerId: Ev.OwnerId; readonly error: ProtocolQuotaError }> =>
  ED.writableOwners(state, name).flatMap((o) => {
    for (const r of o.routes)
      if (r.type === "Pending" && r.failure?.type === "ProtocolQuotaError")
        return [{ ownerId: o.ownerId, error: r.failure }];
    return [];
  });

const reportSyncFailures = (
  syncState: SyncStore,
  name: string,
  onEvent: EvFn,
) => {
  let seen = new Set<object>();
  const report = () => {
    const cur = new Set<object>();
    for (const o of ED.writableOwners(syncState.get(), name))
      for (const r of o.routes) {
        const err =
          r.type === "Pending"
            ? r.failure
            : r.type === "Settled"
              ? r.skippedError
              : null;
        if (!err) continue;
        cur.add(err);
        if (!seen.has(err))
          onEvent({
            _tag: "OwnerSyncFailed",
            ownerId: o.ownerId,
            error: err.type,
          });
      }
    seen = cur;
  };
  syncState.subscribe(report);
  report();
};

export const openLinkyStore = async (
  evolu: ED.EvoluRuntime & Pick<ED.LinkyEvolu, "appOwner">,
  o: {
    readonly syncState: SyncStore;
    readonly kv: KeyValueStorage;
    readonly scopes: M.LinkyScopes;
    readonly hasEvoluRelay: boolean;
    readonly memoryOnly?: boolean;
    readonly backgroundSubscribe?: Pick<
      C.BackgroundSubscribeBatch,
      "batchSize" | "delayMs"
    >;
    readonly onOwnerDeleted?: DelSub;
    readonly onEvent?: EvFn;
    readonly trace?: boolean;
  },
): Promise<M.LinkyStore> => {
  const owner = evolu.appOwner;
  const emit = (e: LinkyEvoluEvent) => o.onEvent?.(e);
  const sub = (
    reason: "boot" | "rotation" | "background",
    owners = store.subscribedOwners(),
  ) => emit({ _tag: "ShardsSubscribed", reason, owners });
  const onTrace =
    o.trace && o.onEvent
      ? (trace: C.StoreTrace | ED.EvoluDbTrace) =>
          emit({ _tag: "Trace", trace })
      : undefined;
  const retKey = (s: string) => `linky.shards.retainedFrom.${owner.id}.${s}`;
  if (o.onEvent) reportSyncFailures(o.syncState, evolu.name, o.onEvent);
  if (o.onOwnerDeleted && o.onEvent)
    o.onOwnerDeleted((ownerId) => emit({ _tag: "OwnerDeleted", ownerId }));
  const db = ED.createEvoluShardDb(evolu, {
    syncState: o.syncState,
    hasEvoluRelay: o.hasEvoluRelay,
    ...(o.onOwnerDeleted && { onOwnerDeleted: o.onOwnerDeleted }),
    onWriteFailed: (write) => emit({ _tag: "WriteFailed", write }),
    onWriteApplied: (write) => emit({ _tag: "WriteApplied", write }),
    onReadSlow: (read) => emit({ _tag: "ReadSlow", read }),
    ...(onTrace && { onTrace }),
  });
  const bg = o.backgroundSubscribe && {
    ...o.backgroundSubscribe,
    onBatchSubscribed: (os: RO<Ev.OwnerId>) => sub("background", os),
  };
  const nat = Schema.NullOr(Schema.Natural);
  const retention: C.ShardRetention = {
    get: (s) => readJson(o.kv, retKey(s), nat, null) ?? undefined,
    set: (s, first) => writeJson(o.kv, retKey(s), first),
  };
  const store = createAccountStore(db, owner, {
    kv: o.kv,
    scopes: o.scopes,
    hasEvoluRelay: o.hasEvoluRelay,
    memoryOnly: o.memoryOnly ?? false,
    retention,
    ...(onTrace && { onTrace }),
    ...(bg && { backgroundSubscribe: bg }),
  });
  await E.runPromise(store.reconcileSync());
  sub("boot");
  store.followPointers((rotation) => {
    const id = store.shardOwner(rotation.scope, rotation.index).id;
    emit({ _tag: "ShardRotated", rotation, owner: id });
    sub("rotation");
  });
  store.subscribeHydration(() => {
    if (!o.onEvent) return;
    const hyd = store.subscribedOwners();
    emit({ _tag: "AccountHydrated", owners: hyd });
    queueMicrotask(() => {
      const after = store.subscribedOwners();
      if (after.length > hyd.length) sub("background", after);
    });
  });
  void E.runPromise(store.repairPointers()).then(
    (rs) => {
      if (!rs.length) return;
      const repairs = rs.map((repair) => ({
        repair,
        owner: store.shardOwner(repair.scope, repair.to).id,
      }));
      emit({ _tag: "ShardPointersRepaired", repairs });
    },
    (error: unknown) => emit({ _tag: "ShardPointerRepairFailed", error }),
  );
  return store;
};

export const openLinkyDatabase = async (
  run: EvoluRun,
  o: {
    readonly mnemonic: string;
    readonly kv: KeyValueStorage;
    readonly envDefaults: RO<string>;
    readonly recommended: RO<string>;
    readonly scopes: M.LinkyScopes;
    readonly hasStoredAccount?: boolean;
    readonly onEvent?: EvFn;
    readonly onDatabaseDeleted?: () => void;
  },
): Promise<M.LinkyStore> => {
  const relayUrls = makeEvoluRelaySettings(o.kv, {
    envDefaults: o.envDefaults,
    recommended: o.recommended,
    hasStoredAccount: o.hasStoredAccount ?? false,
    ...(o.onEvent && { onEvent: o.onEvent }),
  }).activeUrls();
  const delFns = new Set<(id: Ev.OwnerId) => void>();
  const evolu = await openLinkyEvolu(run, {
    mnemonic: o.mnemonic,
    relayUrls,
    memoryOnly: false,
    onOwnerDeleted: (id) => delFns.forEach((fn) => fn(id)),
    ...(o.onDatabaseDeleted && { onDatabaseDeleted: o.onDatabaseDeleted }),
  });
  await awaitDatabaseReady(evolu, run.deps.evoluError);
  return openLinkyStore(evolu, {
    syncState: run.deps.syncState,
    kv: o.kv,
    scopes: o.scopes,
    hasEvoluRelay: toEvoluTransports(relayUrls).length > 0,
    onOwnerDeleted: (fn) => listen(delFns, fn),
    ...(o.onEvent && { onEvent: o.onEvent }),
  });
};
