import * as Ev from "@evolu/common";
import type { ProtocolQuotaError } from "@evolu/common/local-first";
import { Effect, Option, Schema } from "effect";
import * as C from "../core";
import * as M from "../model";
import * as ED from "./evoluShardDb";
import { LinkyEvoluSchema, linkyIndexes } from "./linkyEvoluSchema";

export type { LinkyEvolu } from "./evoluShardDb";
export type EvoluRun = Ev.Run<Ev.EvoluDeps>;
type RO<T> = ReadonlyArray<T>;
type EvFn = (e: LinkyEvoluEvent) => void;
type DelSub = (fn: (ownerId: Ev.OwnerId) => void) => () => void;

export interface KeyValueStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
  readonly removeItem: (key: string) => void;
}
const readJson = <A, I>(
  kv: KeyValueStorage,
  key: string,
  schema: Schema.Codec<A, I>,
  fallback: A,
): A => {
  const raw = kv.getItem(key);
  if (!raw) return fallback;
  try {
    return Option.getOrElse(
      Schema.decodeUnknownOption(schema)(JSON.parse(raw)),
      () => fallback,
    );
  } catch {
    return fallback;
  }
};
const writeJson = (kv: KeyValueStorage, key: string, value: unknown): void => {
  try {
    kv.setItem(key, JSON.stringify(value));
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
export const classifyEvoluOpenError = (err: unknown): EvoluOpenFailureReason =>
  err instanceof EvoluDatabaseRefusedError &&
  (err.evoluError.type === "DatabaseHeldError" ||
    err.evoluError.type === "OtherBuildRunningError")
    ? "otherTab"
    : err instanceof DeviceStorageUnavailableError
      ? "storageUnavailable"
      : "other";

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

const USER_KEY = "linky.evoluServers.user.v1";
const LEGACY_KEY = "linky.evoluServers.v1";
const LEGACY_REMOVED_KEY = "linky.evoluServers.defaultRemoved.v1";
const DISABLED_KEY = "linky.evoluServers.disabled.v1";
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
const normList = (urls: RO<string>): RO<string> => [
  ...new Map(
    urls.flatMap((raw) => {
      const u = normalizeEvoluRelayUrl(raw);
      return u ? [[lc(u), u] as const] : [];
    }),
  ).values(),
];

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
  opts: {
    readonly envDefaults: RO<string>;
    readonly recommended: RO<string>;
    readonly hasStoredAccount: boolean;
    readonly onEvent?: EvFn;
  },
): EvoluRelaySettings => {
  const rec = normList(
    opts.envDefaults.length ? opts.envDefaults : opts.recommended,
  );
  const recSet = new Set(rec.map(lc));
  const isRecommended = (u: string) => recSet.has(lc(u));
  const disabledUrls = () => normList(readJson(kv, DISABLED_KEY, UrlList, []));
  const configuredUrls = () =>
    normList([...rec, ...readJson(kv, USER_KEY, UrlList, [])]);
  const setUrls = (urls: RO<string>) =>
    writeJson(
      kv,
      USER_KEY,
      normList(urls).filter((u) => !isRecommended(u)),
    );

  if (kv.getItem(USER_KEY) === null) {
    const legacyServerUrls = readJson(kv, LEGACY_KEY, UrlList, []);
    const defaultsRemoved = readJson(
      kv,
      LEGACY_REMOVED_KEY,
      Schema.Boolean,
      false,
    );
    const isExistingInstall =
      kv.getItem(LEGACY_KEY) !== null || opts.hasStoredAccount;
    const defs = opts.envDefaults.length ? opts.envDefaults : LEGACY_DEFAULTS;
    setUrls(
      isExistingInstall && !defaultsRemoved
        ? [...defs, ...legacyServerUrls]
        : legacyServerUrls,
    );
    opts.onEvent?.({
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
      writeJson(
        kv,
        DISABLED_KEY,
        normList(
          disabled ? [...cur, norm] : cur.filter((u) => lc(u) !== lc(norm)),
        ),
      );
    },
  };
};

const hydrationKey = (id: Ev.OwnerId) =>
  `linky.shards.awaitingFirstHydration.${id}`;
export const markAwaitingFirstHydration = (
  kv: KeyValueStorage,
  appMnemonic: string,
): void => {
  const owner = C.appOwnerFromMnemonic(appMnemonic);
  if (owner)
    kv.setItem(
      hydrationKey(owner.id),
      globalThis.crypto?.randomUUID?.() ??
        `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
    );
};
export const isAwaitingFirstHydration = (
  kv: KeyValueStorage,
  appOwnerId: Ev.OwnerId,
): boolean => Boolean(kv.getItem(hydrationKey(appOwnerId)));

export const createAccountStore = (
  db: C.ShardDb<M.LinkyDbSchema>,
  appOwner: ED.LinkyEvolu["appOwner"],
  opts: {
    readonly kv: KeyValueStorage;
    readonly scopes?: M.LinkyScopes;
    readonly retention?: C.ShardRetention;
    readonly hasEvoluRelay: boolean;
    readonly memoryOnly?: boolean;
    readonly backgroundSubscribe?: C.BackgroundSubscribeBatch;
    readonly onTrace?: (trace: C.StoreTrace) => void;
  },
): M.LinkyStore => {
  const { kv, hasEvoluRelay, memoryOnly = false, retention, ...rest } = opts;
  const key = hydrationKey(appOwner.id);
  const marker = kv.getItem(key);
  const awaiting = Boolean(marker);
  const effDb: C.ShardDb<M.LinkyDbSchema> = hasEvoluRelay
    ? db
    : {
        ...db,
        isOwnerSynced: () => !awaiting,
        subscribeOwnerSync: () => () => {},
      };
  const store = M.createLinkyStore(effDb, appOwner, {
    ...rest,
    ...(!memoryOnly && retention !== undefined ? { retention } : {}),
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
  return Ev.Name.orThrow(
    `linky-${Math.abs(h).toString(16).padStart(8, "0").slice(0, 8)}`,
  );
};
const appName = Ev.AppName.orThrow("linky");
const readinessQuery = Ev.createQueryBuilder(LinkyEvoluSchema)((db) =>
  db.selectFrom("shardPointer").select("id").limit(1),
);

export const toEvoluTransports = (
  urls: RO<string>,
): RO<Ev.OwnerWebSocketTransport> => [
  ...new Map(
    urls.flatMap((u) => {
      const p = Ev.WebSocketUrlFromString.fromUnknown(u);
      return p.ok
        ? [[p.value, { type: "WebSocket" as const, url: p.value }]]
        : [];
    }),
  ).values(),
];
const deferDispose = (run: EvoluRun, res: AsyncDisposable) => {
  if ("defer" in run && typeof run.defer === "function")
    try {
      run.defer(() => res[Symbol.asyncDispose]());
    } catch {
      void Promise.resolve(res[Symbol.asyncDispose]()).catch(() => {});
    }
};

export const openLinkyEvolu = async (
  run: EvoluRun,
  opts: {
    readonly mnemonic: string | null;
    readonly relayUrls: RO<string>;
    readonly memoryOnly: boolean;
    readonly onDatabaseDeleted?: () => void;
    readonly onOwnerDeleted?: (ownerId: Ev.OwnerId) => void;
  },
): Promise<ED.LinkyEvolu> => {
  if (
    !opts.memoryOnly &&
    (await run.deps.getDevicePersistence()) === "NotPersisted"
  )
    throw new DeviceStorageUnavailableError();
  const base = {
    appName,
    indexes: linkyIndexes,
    transports: toEvoluTransports(opts.relayUrls),
    ...(opts.onOwnerDeleted ? { onOwnerDeleted: opts.onOwnerDeleted } : {}),
  };
  if (opts.mnemonic !== null || opts.memoryOnly) {
    const appOwner =
      opts.mnemonic !== null
        ? C.appOwnerFromMnemonic(opts.mnemonic)
        : Ev.createAppOwner(Ev.createOwnerSecret(run.deps));
    if (!appOwner) throw new InvalidAppMnemonic();
    const evolu = await run.ok(
      Ev.createEvolu(LinkyEvoluSchema, {
        ...base,
        ...(opts.mnemonic !== null
          ? { evolu7Name: generateDbNameFromMnemonic(opts.mnemonic) }
          : {}),
        appOwner,
        memoryOnly: opts.memoryOnly,
        ...(opts.onDatabaseDeleted
          ? { onDatabaseDeleted: opts.onDatabaseDeleted }
          : {}),
      }),
    );
    deferDispose(run, evolu);
    return evolu;
  }
  const app = await run.orThrow(
    Ev.createEvoluApp(LinkyEvoluSchema, {
      ...base,
      evolu7Name: generateDbNameFromMnemonic(null),
      auth: { type: "InstantStart" },
      createFirstAppOwner: true,
    }),
  );
  deferDispose(run, app);
  const current = app.current.get();
  if (!current) throw new Error("Evolu opened no app owner");
  if (opts.onDatabaseDeleted)
    app.current.subscribe(
      () =>
        app.current.get()?.evolu !== current.evolu &&
        opts.onDatabaseDeleted?.(),
    );
  return current.evolu;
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
          finish(() =>
            reject(
              ref
                ? new EvoluDatabaseRefusedError(ref)
                : e instanceof Error
                  ? e
                  : new Error(String(e)),
            ),
          );
        },
      );
  });

const writableOwners = (state: Ev.SyncState | null, name: string) => {
  const tenant = state?.tenants.find((t) => t.name === name);
  return tenant?.type === "Active"
    ? tenant.owners.filter((o) => o.type === "Writable")
    : [];
};
export const syncStateQuotaErrors = (
  state: Ev.SyncState | null,
  name: string,
): RO<{ readonly ownerId: Ev.OwnerId; readonly error: ProtocolQuotaError }> =>
  writableOwners(state, name).flatMap((o) => {
    const r = o.routes.find(
      (x) => x.type === "Pending" && x.failure?.type === "ProtocolQuotaError",
    );
    return r?.type === "Pending" && r.failure?.type === "ProtocolQuotaError"
      ? [{ ownerId: o.ownerId, error: r.failure }]
      : [];
  });

const reportSyncFailures = (
  syncState: Ev.ReadonlyStore<Ev.SyncState | null>,
  name: string,
  onEvent: EvFn,
) => {
  let reported = new Set<object>();
  const report = () => {
    const cur = new Set<object>();
    for (const o of writableOwners(syncState.get(), name))
      for (const r of o.routes) {
        const err =
          r.type === "Pending"
            ? r.failure
            : r.type === "Settled"
              ? r.skippedError
              : null;
        if (err) {
          cur.add(err);
          if (!reported.has(err))
            onEvent({
              _tag: "OwnerSyncFailed",
              ownerId: o.ownerId,
              error: err.type,
            });
        }
      }
    reported = cur;
  };
  syncState.subscribe(report);
  report();
};

export const openLinkyStore = async (
  evolu: ED.EvoluRuntime & Pick<ED.LinkyEvolu, "appOwner">,
  opts: {
    readonly syncState: Ev.ReadonlyStore<Ev.SyncState | null>;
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
  const {
    syncState,
    kv,
    scopes,
    hasEvoluRelay,
    memoryOnly = false,
    onOwnerDeleted,
    onEvent,
  } = opts;
  const owner = evolu.appOwner;
  const onTrace =
    opts.trace && onEvent
      ? (t: C.StoreTrace | ED.EvoluDbTrace) =>
          onEvent({ _tag: "Trace", trace: t })
      : undefined;
  const retKey = (s: string) => `linky.shards.retainedFrom.${owner.id}.${s}`;
  if (onEvent) reportSyncFailures(syncState, evolu.name, onEvent);
  if (onOwnerDeleted && onEvent)
    onOwnerDeleted((ownerId) => onEvent({ _tag: "OwnerDeleted", ownerId }));
  const emitSub = (
    reason: "boot" | "rotation" | "background",
    owners: RO<Ev.OwnerId>,
  ) => onEvent?.({ _tag: "ShardsSubscribed", reason, owners });

  const store = createAccountStore(
    ED.createEvoluShardDb(evolu, {
      syncState,
      hasEvoluRelay,
      ...(onOwnerDeleted ? { onOwnerDeleted } : {}),
      onWriteFailed: (write) => onEvent?.({ _tag: "WriteFailed", write }),
      onWriteApplied: (write) => onEvent?.({ _tag: "WriteApplied", write }),
      onReadSlow: (read) => onEvent?.({ _tag: "ReadSlow", read }),
      ...(onTrace ? { onTrace } : {}),
    }),
    owner,
    {
      kv,
      scopes,
      hasEvoluRelay,
      memoryOnly,
      ...(onTrace ? { onTrace } : {}),
      ...(opts.backgroundSubscribe
        ? {
            backgroundSubscribe: {
              ...opts.backgroundSubscribe,
              onBatchSubscribed: (o) => emitSub("background", o),
            },
          }
        : {}),
      retention: {
        get: (s) =>
          readJson(kv, retKey(s), Schema.NullOr(Schema.Natural), null) ??
          undefined,
        set: (s, first) => writeJson(kv, retKey(s), first),
      },
    },
  );
  await Effect.runPromise(store.reconcileSync());
  emitSub("boot", store.subscribedOwners());
  store.followPointers((rotation) => {
    onEvent?.({
      _tag: "ShardRotated",
      rotation,
      owner: store.shardOwner(rotation.scope, rotation.index).id,
    });
    emitSub("rotation", store.subscribedOwners());
  });
  store.subscribeHydration(() => {
    if (!onEvent) return;
    const hyd = store.subscribedOwners();
    onEvent({ _tag: "AccountHydrated", owners: hyd });
    queueMicrotask(() => {
      const after = store.subscribedOwners();
      if (after.length > hyd.length) emitSub("background", after);
    });
  });
  void Effect.runPromise(store.repairPointers()).then(
    (repairs) =>
      repairs.length &&
      onEvent?.({
        _tag: "ShardPointersRepaired",
        repairs: repairs.map((repair) => ({
          repair,
          owner: store.shardOwner(repair.scope, repair.to).id,
        })),
      }),
    (error: unknown) => onEvent?.({ _tag: "ShardPointerRepairFailed", error }),
  );
  return store;
};

export const openLinkyDatabase = async (
  run: EvoluRun,
  opts: {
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
  const relayUrls = makeEvoluRelaySettings(opts.kv, {
    envDefaults: opts.envDefaults,
    recommended: opts.recommended,
    hasStoredAccount: opts.hasStoredAccount ?? false,
    ...(opts.onEvent ? { onEvent: opts.onEvent } : {}),
  }).activeUrls();
  const delFns = new Set<(id: Ev.OwnerId) => void>();
  const evolu = await openLinkyEvolu(run, {
    mnemonic: opts.mnemonic,
    relayUrls,
    memoryOnly: false,
    onOwnerDeleted: (id) => delFns.forEach((fn) => fn(id)),
    ...(opts.onDatabaseDeleted
      ? { onDatabaseDeleted: opts.onDatabaseDeleted }
      : {}),
  });
  await awaitDatabaseReady(evolu, run.deps.evoluError);
  return openLinkyStore(evolu, {
    syncState: run.deps.syncState,
    kv: opts.kv,
    scopes: opts.scopes,
    hasEvoluRelay: toEvoluTransports(relayUrls).length > 0,
    onOwnerDeleted: (fn) => (delFns.add(fn), () => void delFns.delete(fn)),
    ...(opts.onEvent ? { onEvent: opts.onEvent } : {}),
  });
};
