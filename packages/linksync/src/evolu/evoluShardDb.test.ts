import {
  AppName,
  createEvolu,
  createIdFromString,
  createRun,
  createStore,
  createUnknownError,
  createWorker,
  createXChaCha20Poly1305,
  deriveShardOwner,
  err,
  FiniteNumber,
  Millis,
  Name,
  ok,
  PositiveInt,
  sqliteQueryStringToSqliteQuery,
  testCreateBroadcastChannel,
  testCreateDeps,
  testCreateMessageChannel,
  testCreateMessagePort,
  testCreateTime,
  waitForAbort,
  WebSocketUrlFromString,
  type CreateWebSocket,
  type DeleteOwnerError,
  type LockManagerDep,
  type MessagePort,
  type MutationOptions,
  type OwnerId,
  type Result,
  type Row,
  type ShardOwner,
  type SharedWorker,
  type SharedWorkerSelf,
  type SqliteDriver,
  type SqliteQuery,
  type SqliteQueryParameters,
  type SqliteRow,
  type SqliteValue,
} from "@evolu/common";
import {
  Counter,
  createEvoluDeps,
  createInitialTimestamp,
  createProtocolBroadcastMessagesFromCrdtMessages,
  createTimestamp,
  DbChange,
  evoluSchemaToSqliteSchema,
  initSharedWorker,
  startDbWorker,
  type DbWorkerInit,
  type SharedWorkerInput,
  type SharedWorkerOutput,
  type SyncRoute,
  type SyncState,
} from "@evolu/common/local-first";
import { installPolyfills } from "@evolu/common/polyfills";
import { Effect } from "effect";
import {
  DatabaseSync,
  type SQLInputValue,
  type StatementSync,
} from "node:sqlite";

installPolyfills();
import { testAppOwner } from "../testing/toy";
import {
  createEvoluShardDb,
  type EvoluDbTrace,
  type EvoluRuntime,
  type FailedWrite,
} from "./evoluShardDb";
import { LinkyEvoluSchema, linkyIndexes } from "./linkyEvoluSchema";

const name = Name.orThrow("linky-test");

interface Recorded {
  readonly kind: string;
  readonly table: string;
  readonly row: Record<string, unknown>;
  readonly options: MutationOptions;
}

/**
 * A stand-in for the Evolu instance: records every mutation and query, and
 * answers queries with the rows a test seeds. Mutations succeed in a
 * microtask unless the test holds them.
 */
const fakeEvolu = () => {
  const mutations: Recorded[] = [];
  let rows: ReadonlyArray<Row> = [];
  let historyHead = 0;
  let headLoads = 0;
  let headHeld: Promise<void> | null = null;
  let releaseHead = () => {};
  let held: Recorded[] | null = null;
  const fresh: string[] = [];
  const mutation =
    (kind: string) =>
    (table: string, row: Record<string, unknown>, options: MutationOptions) => {
      // Evolu throws for an undefined column, with the batch's earlier rows queued.
      if (Object.values(row).includes(undefined)) throw new Error("undefined");
      const recorded = { kind, table, row, options };
      mutations.push(recorded);
      if (held === null) queueMicrotask(() => options.onSuccess?.());
      else held.push(recorded);
      return { id: row.id };
    };
  const deletedOwners: ShardOwner[] = [];
  let deleteOwnerResult: Result<void, DeleteOwnerError> = ok();
  const runtime: EvoluRuntime = {
    name,
    loadQuery: (query, options) => {
      const { sql } = sqliteQueryStringToSqliteQuery(query);
      if (sql.includes(`from "evolu_history"`)) {
        headLoads += 1;
        const head = [
          { id: "", rev: historyHead, ts: new Uint8Array([historyHead]) },
        ];
        return (headHeld ?? Promise.resolve()).then(() => head);
      }
      if (options?.cache === false) fresh.push(sql);
      return Promise.resolve(rows);
    },
    subscribeQuery: () => () => () => {},
    upsert: mutation("upsert"),
    update: mutation("update"),
    getMutationSize: () => 1,
    useOwner: () => () => {},
    deleteOwner: (owner) => {
      deletedOwners.push(owner);
      return Promise.resolve(deleteOwnerResult);
    },
  };
  return {
    runtime,
    mutations,
    fresh,
    deletedOwners,
    failDeleteOwner: (error: DeleteOwnerError) => {
      deleteOwnerResult = err(error);
    },
    seed: (next: ReadonlyArray<Row>) => {
      rows = next;
    },
    /** A change stored in the history, as a sync round or a write adds one. */
    storeChange: () => {
      historyHead += 1;
    },
    headLoads: () => headLoads,
    /** Holds every history-head load until `releaseHead`. */
    holdHead: () => {
      headHeld = new Promise((resolve) => {
        releaseHead = () => {
          headHeld = null;
          resolve();
        };
      });
    },
    releaseHead: () => releaseHead(),
    hold: () => {
      held = [];
    },
    succeed: () => {
      for (const { options } of held ?? []) options.onSuccess?.();
      held = null;
    },
    fail: () => {
      for (const { options } of held ?? [])
        options.onError?.(createUnknownError("disk full"));
      held = null;
    },
  };
};

const syncStore = () => createStore<SyncState | null>(null);

const complete: SyncRoute = {
  type: "Complete",
  transportId: createIdFromString<"SyncTransport">("transport"),
  completeAt: Millis.orThrow(1),
  lastSentAt: Millis.orThrow(1),
  lastReceivedAt: null,
};

const stateWith = (
  owners: ReadonlyArray<OwnerId>,
  route: SyncRoute = complete,
): SyncState => ({
  transports: [],
  tenants: [
    {
      type: "Active",
      name,
      owners: owners.map((ownerId) => ({
        type: "Writable",
        ownerId,
        routes: [route],
      })),
    },
  ],
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const open = (
  runtime: EvoluRuntime,
  options: {
    readonly syncState?: ReturnType<typeof syncStore>;
    readonly onWriteFailed?: (write: FailedWrite) => void;
    readonly onTrace?: (trace: EvoluDbTrace) => void;
  } = {},
) =>
  createEvoluShardDb(runtime, {
    syncState: options.syncState ?? syncStore(),
    hasEvoluRelay: true,
    ...(options.onWriteFailed ? { onWriteFailed: options.onWriteFailed } : {}),
    ...(options.onTrace ? { onTrace: options.onTrace } : {}),
  });

describe("evolu shard db", () => {
  it("hands Evolu a SqliteBoolean tombstone and the owner with its write key", async () => {
    const fake = fakeEvolu();
    const db = open(fake.runtime);
    const owner = testAppOwner();
    const id = createIdFromString("contact/c1");
    await Effect.runPromise(
      db.mutate([
        {
          kind: "update",
          table: "contact",
          owner,
          row: { id, isDeleted: true },
        },
      ]),
    );
    expect(fake.mutations).toEqual([
      {
        kind: "update",
        table: "contact",
        row: { id, isDeleted: 1 },
        options: expect.objectContaining({ owner }),
      },
    ]);
  });

  it("queues none of a batch when one row does not fit its column type", async () => {
    const fake = fakeEvolu();
    const db = open(fake.runtime);
    const owner = testAppOwner();
    const result = await Effect.runPromise(
      Effect.result(
        db.mutate([
          { kind: "upsert", table: "setting", owner, row: valid("a") },
          {
            kind: "upsert",
            table: "setting",
            owner,
            row: { ...valid("b"), value: "" },
          },
        ]),
      ),
    );
    expect(result._tag).toBe("Failure");
    expect(fake.mutations).toEqual([]);
  });

  it("omits an undefined column, which Evolu would throw for mid-batch", async () => {
    const fake = fakeEvolu();
    const db = open(fake.runtime);
    const owner = testAppOwner();
    const id = createIdFromString("contact/c1");
    await Effect.runPromise(
      db.mutate([
        { kind: "upsert", table: "setting", owner, row: valid("a") },
        {
          kind: "update",
          table: "contact",
          owner,
          row: { id, name: undefined },
        },
      ]),
    );
    expect(fake.mutations.map(({ row }) => row)).toEqual([valid("a"), { id }]);
  });

  it("reads back a tombstone an Evolu 7 update created, which has no createdAt", async () => {
    const fake = fakeEvolu();
    const db = open(fake.runtime);
    const ownerId = testAppOwner().id;
    const at = "2026-01-01T00:00:00.000Z";
    fake.seed([
      { id: "c1", ownerId, createdAt: null, updatedAt: at, isDeleted: 1 },
    ]);
    expect(await Effect.runPromise(db.readTable("contact"))).toEqual([
      { id: "c1", ownerId, createdAt: at, updatedAt: at, isDeleted: 1 },
    ]);
  });

  it("reports a completed round only once its history check settled, so every read after the report is fresh", async () => {
    const fake = fakeEvolu();
    const syncState = syncStore();
    const db = open(fake.runtime, { syncState });
    const owner = testAppOwner();
    const heard: string[] = [];
    db.subscribeOwnerSync(() => heard.push("synced"));
    await Effect.runPromise(db.readTable("contact"));

    fake.holdHead();
    fake.storeChange();
    syncState.set(stateWith([owner.id]));
    await settle();
    // Evolu reports the round complete; the adapter has not, and serves the cache as before the round.
    expect(db.isOwnerSynced(owner.id)).toBe(false);
    expect(heard).toEqual([]);
    await Effect.runPromise(db.readTable("contact"));
    expect(fake.fresh).toEqual([]);

    fake.releaseHead();
    await settle();
    expect(db.isOwnerSynced(owner.id)).toBe(true);
    expect(heard).toEqual(["synced"]);
    await Effect.runPromise(db.readTable("contact"));
    expect(fake.fresh).toEqual(['select * from "contact"']);
  });

  it("does not count an owner synced when a Settled route has null completeAt", async () => {
    const fake = fakeEvolu();
    const syncState = syncStore();
    const db = open(fake.runtime, { syncState });
    const owner = testAppOwner();
    syncState.set(
      stateWith([owner.id], {
        type: "Settled",
        transportId: complete.transportId,
        skippedError: {
          type: "ProtocolChangeTooLargeError",
          timestamp: createInitialTimestamp(testCreateDeps()),
          size: PositiveInt.orThrow(100_000),
          at: Millis.orThrow(1),
        },
        completeAt: null,
        lastSentAt: Millis.orThrow(1),
        lastReceivedAt: Millis.orThrow(1),
      }),
    );
    await settle();
    expect(db.isOwnerSynced(owner.id)).toBe(false);

    syncState.set(
      stateWith([owner.id], {
        type: "Settled",
        transportId: complete.transportId,
        skippedError: {
          type: "DecryptWithXChaCha20Poly1305Error",
          error: createUnknownError("invalid tag"),
          at: Millis.orThrow(1),
        },
        completeAt: null,
        lastSentAt: Millis.orThrow(1),
        lastReceivedAt: Millis.orThrow(1),
      }),
    );
    await settle();
    expect(db.isOwnerSynced(owner.id)).toBe(false);
  });
});

const valid = (key: string) => ({
  id: createIdFromString(`setting/${key}`),
  key,
  value: "v",
});

/**
 * Evolu's own query compiler over a real SQLite table, so the SQL the
 * adapter builds is what decides which rows come back.
 */
const sqliteEvolu = () => {
  const sqlite = new DatabaseSync(":memory:");
  const loaded: Array<ReadonlyArray<Record<string, unknown>>> = [];
  sqlite.exec(
    `create table cashuProof (id text, ownerId text, createdAt text, updatedAt text,
      isDeleted integer, state text, operationId text, keysetId text, mint text,
      primary key (ownerId, id)) without rowid`,
  );
  for (const index of evoluSchemaToSqliteSchema(LinkyEvoluSchema, linkyIndexes)
    .indexes)
    if (index.sql.includes(`on "cashuProof"`)) sqlite.exec(index.sql);
  const runtime: EvoluRuntime = {
    ...fakeEvolu().runtime,
    loadQuery: (query) => {
      const { sql, parameters } = sqliteQueryStringToSqliteQuery(query);
      const bound = parameters.filter(
        (value) => typeof value === "string" || typeof value === "number",
      );
      const rows = sqlite.prepare(sql).all(...bound);
      loaded.push(rows);
      return Promise.resolve(
        rows.map((row) => ({
          id: String(row.id),
          ownerId: String(row.ownerId),
          createdAt: String(row.createdAt),
          updatedAt: String(row.updatedAt),
          isDeleted: row.isDeleted === null ? null : Number(row.isDeleted),
          state: row.state === null ? null : String(row.state),
          operationId:
            row.operationId === null ? null : String(row.operationId),
          keysetId: row.keysetId === null ? null : String(row.keysetId),
          mint: row.mint === null ? null : String(row.mint),
        })),
      );
    },
  };
  const insert = (row: {
    readonly id: string;
    readonly ownerId: OwnerId;
    readonly createdAt: string;
    readonly isDeleted?: 1;
    readonly state?: string;
    readonly operationId?: string;
    readonly keysetId?: string;
    readonly mint?: string;
  }) =>
    sqlite
      .prepare(
        `insert into cashuProof (id, ownerId, createdAt, updatedAt, isDeleted, state, operationId, keysetId, mint)
          values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.ownerId,
        row.createdAt,
        row.createdAt,
        row.isDeleted ?? null,
        row.state ?? null,
        row.operationId ?? null,
        row.keysetId ?? null,
        row.mint ?? null,
      );
  return {
    db: createEvoluShardDb(runtime, {
      syncState: syncStore(),
      hasEvoluRelay: false,
    }),
    insert,
    loaded,
  };
};

describe("evolu shard db filtered reads over SQLite", () => {
  const older = testAppOwner(1).id;
  const newer = testAppOwner(2).id;
  const unrelated = testAppOwner(3).id;
  const at = "2026-01-01T00:00:00.000Z";
  const unspent = ["available", "held", "handedOut", "externalized"];
  const keysOf = (rows: ReadonlyArray<{ id: string; ownerId: OwnerId }>) =>
    rows.map((row) => `${row.id}@${row.ownerId === older ? 0 : 1}`).sort();

  it("returns every copy of the ids with a live matching copy, tombstones and spent marks included", async () => {
    const { db, insert, loaded } = sqliteEvolu();
    // Copied forward, then spent: only a tombstone matches.
    insert({
      id: "gone",
      ownerId: older,
      createdAt: at,
      isDeleted: 1,
      state: "available",
    });
    insert({ id: "gone", ownerId: newer, createdAt: at, state: "spent" });
    // Spent on another device in a shard this one already copied it out of.
    insert({
      id: "raced",
      ownerId: older,
      createdAt: at,
      isDeleted: 1,
      state: "spent",
    });
    insert({ id: "raced", ownerId: newer, createdAt: at, state: "held" });
    // Spent in an older shard while a device unaware of it wrote it anew.
    insert({ id: "stale", ownerId: older, createdAt: at, state: "spent" });
    insert({ id: "stale", ownerId: newer, createdAt: at, state: "available" });
    insert({ id: "live", ownerId: older, createdAt: at, state: "available" });
    insert({
      id: "removed",
      ownerId: older,
      createdAt: at,
      isDeleted: 1,
      state: "available",
    });

    const rows = await Effect.runPromise(
      db.readCopiesWhere("cashuProof", "state", unspent),
    );

    expect(keysOf(rows)).toEqual([
      "live@0",
      "raced@0",
      "raced@1",
      "stale@0",
      "stale@1",
    ]);
    // The query itself narrows; nothing beyond these copies leaves SQLite.
    expect(loaded.map((result) => result.length)).toEqual([5]);
  });

  it("matches on tombstoned copies too when asked", async () => {
    const { db, insert } = sqliteEvolu();
    // Spent under the send by another device after this one copied it forward.
    insert({
      id: "raced",
      ownerId: older,
      createdAt: at,
      isDeleted: 1,
      state: "spent",
      operationId: "send",
    });
    insert({ id: "raced", ownerId: newer, createdAt: at, state: "available" });
    insert({ id: "other", ownerId: older, createdAt: at, operationId: "else" });

    const live = await Effect.runPromise(
      db.readCopiesWhere("cashuProof", "operationId", ["send"]),
    );
    const any = await Effect.runPromise(
      db.readCopiesWhere("cashuProof", "operationId", ["send"], {
        matchTombstones: true,
      }),
    );

    expect(live).toEqual([]);
    expect(keysOf(any)).toEqual(["raced@0", "raced@1"]);
  });

  it("reads the earliest created copy per value among the given owners", async () => {
    const { db, insert } = sqliteEvolu();
    insert({
      id: "a",
      ownerId: unrelated,
      createdAt: "2026-01-01T00:00:00.000Z",
      keysetId: "00aa",
      mint: "unrelated",
    });
    insert({
      id: "b",
      ownerId: older,
      createdAt: "2026-01-02T00:00:00.000Z",
      isDeleted: 1,
      keysetId: "00aa",
      mint: "first",
    });
    insert({
      id: "c",
      ownerId: newer,
      createdAt: "2026-01-03T00:00:00.000Z",
      keysetId: "00aa",
      mint: "second",
    });
    insert({
      id: "d",
      ownerId: newer,
      createdAt: "2026-01-01T00:00:00.000Z",
      keysetId: "00cc",
      mint: "unasked",
    });

    const rows = await Effect.runPromise(
      db.readOldest(
        "cashuProof",
        "keysetId",
        ["00aa", "00bb"],
        [older, newer],
        "mint",
      ),
    );

    expect(rows.map((row) => row.mint)).toEqual(["first"]);
  });
});

const createInMemoryLockManager = (): LockManagerDep["lockManager"] => {
  const held = new Map<string, Promise<void>>();
  const request: LockManagerDep["lockManager"]["request"] = async <T>(
    lockName: string,
    optionsOrCallback: LockOptions | ((lock: Lock | null) => Promise<T> | T),
    maybeCallback?: (lock: Lock | null) => Promise<T> | T,
  ): Promise<T> => {
    const options =
      typeof optionsOrCallback === "function" ? {} : optionsOrCallback;
    const callback =
      typeof optionsOrCallback === "function"
        ? optionsOrCallback
        : maybeCallback;
    if (!callback) throw new Error("Missing lock callback");
    if (options.ifAvailable && held.has(lockName)) return callback(null);
    while (held.has(lockName)) {
      const waiting = held.get(lockName);
      if (!waiting) break;
      if (options.signal?.aborted)
        throw options.signal.reason ?? new Error("Lock request aborted");
      await new Promise<void>((resolve, reject) => {
        const signal = options.signal;
        const onAbort = () =>
          reject(signal?.reason ?? new Error("Lock request aborted"));
        signal?.addEventListener("abort", onAbort, { once: true });
        void waiting.then(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        });
      });
    }
    if (options.signal?.aborted)
      throw options.signal.reason ?? new Error("Lock request aborted");
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    held.set(lockName, promise);
    try {
      return await callback({
        name: lockName,
        mode: options.mode ?? "exclusive",
      });
    } finally {
      held.delete(lockName);
      release();
    }
  };
  return {
    request,
    query: () =>
      Promise.resolve({
        held: [...held.keys()].map((heldName) => ({
          name: heldName,
          mode: "exclusive" as const,
        })),
        pending: [],
      }),
  };
};

const toSqliteInput = (value: SqliteValue): SQLInputValue => value;

const toSqliteRow = (record: Record<string, unknown>): SqliteRow => {
  const row: Record<string, SqliteValue> = {};
  for (const [key, value] of Object.entries(record)) {
    if (
      value === null ||
      typeof value === "string" ||
      value instanceof Uint8Array
    ) {
      row[key] = value;
    } else if (typeof value === "number") {
      row[key] = FiniteNumber.orThrow(value);
    } else if (typeof value === "bigint") {
      row[key] = FiniteNumber.orThrow(Number(value));
    }
  }
  return row;
};

const runStatement = (
  statement: StatementSync,
  parameters: SqliteQueryParameters,
) => {
  const bound = parameters.map(toSqliteInput);
  if (statement.columns().length > 0) {
    return {
      rows: statement.all(...bound).map(toSqliteRow),
      changes: 0,
    };
  }
  const info = statement.run(...bound);
  return { rows: [], changes: Number(info.changes) };
};

/**
 * Minimal in-memory WebSocket relay that accepts injected binary Evolu protocol
 * frames so tests can deliver real encrypted sync messages (including
 * older-timestamp changes) through Evolu's `ApplySyncMessage` pipeline.
 */
const createInMemoryRelay = (): {
  readonly createWebSocket: CreateWebSocket;
  readonly deliver: (frame: Uint8Array) => void;
} => {
  const listeners = new Set<(data: ArrayBuffer) => void>();
  return {
    createWebSocket: (_url, options) => () => {
      const receive = (data: ArrayBuffer) => {
        options?.onMessage?.(data);
      };
      listeners.add(receive);
      queueMicrotask(() => options?.onOpen?.());
      return Promise.resolve(
        ok({
          send: () => ok(),
          getReadyState: () => "open" as const,
          isOpen: () => true,
          reconnect: () => {},
          [Symbol.dispose]: () => {
            listeners.delete(receive);
          },
          [Symbol.asyncDispose]: () => {
            listeners.delete(receive);
            return Promise.resolve();
          },
        }),
      );
    },
    deliver: (frame) => {
      const buffer = new ArrayBuffer(frame.byteLength);
      new Uint8Array(buffer).set(frame);
      for (const listener of listeners) queueMicrotask(() => listener(buffer));
    },
  };
};

interface RealEvoluHarness {
  readonly openInstance: (options: {
    readonly appOwner: ReturnType<typeof testAppOwner>;
    readonly withRelay?: boolean;
  }) => Promise<{
    readonly evolu: Parameters<typeof createEvoluShardDb>[0];
    readonly db: ReturnType<typeof createEvoluShardDb>;
    readonly rawSqlite: () => DatabaseSync;
    readonly dispose: () => Promise<void>;
  }>;
  readonly dispose: () => Promise<void>;
}

/**
 * Runs the real Evolu SharedWorker + DbWorker + `node:sqlite` stack in-process
 * so subscription invalidation, query plans, sync messages, and `deleteOwner`
 * execute against Evolu's actual runtime.
 */
const createRealEvoluHarness = (
  options: {
    readonly nowMs?: number;
    readonly createWebSocket?: CreateWebSocket;
  } = {},
): RealEvoluHarness => {
  const lockManager = createInMemoryLockManager();
  const dbs = new Map<string, DatabaseSync>();
  const runs: Array<AsyncDisposable> = [];
  const createSqliteDriver = (dbName: Name) => () => {
    let sqlite = dbs.get(dbName);
    if (!sqlite) {
      sqlite = new DatabaseSync(":memory:");
      const db = sqlite;
      db.function(
        "evolu_skiplist_insert",
        (ownerId: SQLInputValue, ts: SQLInputValue, level: SQLInputValue) => {
          const result = db
            .prepare(
              `insert or ignore into "evolu_timestamp" ("ownerId", "t", "l") values (?, ?, ?)`,
            )
            .run(ownerId, ts, level);
          return Number(result.changes > 0 ? 1 : 0);
        },
      );
      db.function("evolu_skiplist_size", (ownerId: SQLInputValue) => {
        const row = db
          .prepare(
            `select count(*) as size from "evolu_timestamp" where "ownerId" = ?`,
          )
          .get(ownerId);
        return Number(row?.size ?? 0);
      });
      db.function(
        "evolu_skiplist_timestamp_at",
        (ownerId: SQLInputValue, index: SQLInputValue) => {
          const row = db
            .prepare(
              `select "t" from "evolu_timestamp" where "ownerId" = ? order by "t" limit 1 offset ?`,
            )
            .get(ownerId, index);
          const t = row?.t;
          return t instanceof Uint8Array ? t : null;
        },
      );
      dbs.set(dbName, sqlite);
    }
    const db = sqlite;
    const driver: SqliteDriver = {
      exec: (query: SqliteQuery) =>
        runStatement(db.prepare(query.sql), query.parameters),
      prepare: (sqlText) => {
        const statement = db.prepare(sqlText);
        return {
          exec: (parameters) => runStatement(statement, parameters),
          [Symbol.dispose]: () => {},
        };
      },
      iterate: (query, onRow) => {
        const statement = db.prepare(query.sql);
        for (const row of statement.iterate(
          ...query.parameters.map(toSqliteInput),
        )) {
          if (!onRow(toSqliteRow(row))) break;
        }
      },
      deleteDatabase: () => {
        dbs.delete(dbName);
      },
      export: () => new Uint8Array(),
      [Symbol.dispose]: () => {},
    };
    return Promise.resolve(ok(driver));
  };

  const baseDeps = {
    ...testCreateDeps(),
    ...(options.nowMs === undefined
      ? {}
      : { time: testCreateTime({ startAt: Millis.orThrow(options.nowMs) }) }),
    consoleStoreOutputEntry: createStore(null),
  };
  const relaySocket =
    options.createWebSocket ?? createInMemoryRelay().createWebSocket;
  type SwPort = MessagePort<SharedWorkerOutput, SharedWorkerInput>;
  let swStarted = false;
  let onConnectHandler: ((port: SwPort) => void) | null = null;
  const pendingPorts: SwPort[] = [];
  const swSelf: SharedWorkerSelf<SharedWorkerInput, SharedWorkerOutput> = {
    get onConnect() {
      return onConnectHandler;
    },
    set onConnect(fn) {
      onConnectHandler = fn;
      if (fn) for (const port of pendingPorts.splice(0)) fn(port);
    },
    [Symbol.dispose]: () => {
      onConnectHandler = null;
      pendingPorts.length = 0;
    },
  };
  const connectSharedWorker = (): SharedWorker<
    SharedWorkerInput,
    SharedWorkerOutput
  > => {
    if (!swStarted) {
      swStarted = true;
      const swRun = createRun({
        ...baseDeps,
        createMessageChannel: testCreateMessageChannel,
        createMessagePort: testCreateMessagePort,
        createBroadcastChannel: testCreateBroadcastChannel,
        createWebSocket: relaySocket,
        lockManager,
      });
      runs.push(swRun);
      void swRun(async (r) => {
        await r.ok(initSharedWorker(swSelf));
        return r(waitForAbort);
      });
    }
    const channel = testCreateMessageChannel<
      SharedWorkerInput,
      SharedWorkerOutput
    >();
    if (onConnectHandler) onConnectHandler(channel.port2);
    else pendingPorts.push(channel.port2);
    return {
      port: channel.port1,
      [Symbol.dispose]: () => {
        channel[Symbol.dispose]();
      },
    };
  };

  const createDbWorker = () =>
    createWorker<DbWorkerInit>((self) => {
      const dbRun = createRun({
        ...baseDeps,
        createSqliteDriver,
        deleteDatabaseFiles: () => () => Promise.resolve(ok()),
        createMessagePort: testCreateMessagePort,
        createBroadcastChannel: testCreateBroadcastChannel,
        lockManager,
      });
      runs.push(dbRun);
      void dbRun(startDbWorker(self));
    });

  return {
    openInstance: async ({ appOwner, withRelay = false }) => {
      const deps = createEvoluDeps({
        ...baseDeps,
        createDbWorker,
        createStoredWorker: connectSharedWorker,
        createBroadcastChannel: testCreateBroadcastChannel,
        createMessageChannel: testCreateMessageChannel,
        getDevicePersistence: () => Promise.resolve("Persisted"),
        lockManager,
        reloadApp: () => {},
      });
      const instanceRun = createRun({ ...baseDeps, ...deps });
      runs.push(instanceRun);
      const transports = withRelay
        ? [
            {
              type: "WebSocket" as const,
              url: WebSocketUrlFromString.orThrow("wss://relay.example"),
            },
          ]
        : [];
      const evolu = await instanceRun.ok(
        createEvolu(LinkyEvoluSchema, {
          appName: AppName.orThrow("linky"),
          appOwner,
          indexes: linkyIndexes,
          transports,
        }),
      );
      const db = createEvoluShardDb(evolu, {
        syncState: deps.syncState,
        hasEvoluRelay: withRelay,
      });
      await Effect.runPromise(db.readTable("shardPointer"));
      return {
        evolu,
        db,
        rawSqlite: () => {
          const sqlite = dbs.get(evolu.name);
          if (!sqlite) throw new Error(`Missing sqlite db ${evolu.name}`);
          return sqlite;
        },
        dispose: async () => {
          await evolu[Symbol.asyncDispose]();
          deps[Symbol.dispose]();
        },
      };
    },
    dispose: async () => {
      await Promise.all(runs.map((r) => r[Symbol.asyncDispose]()));
      for (const db of dbs.values()) db.close();
      dbs.clear();
    },
  };
};

const waitFor = async (
  predicate: () => boolean,
  timeoutMs = 2000,
): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline)
      throw new Error("Timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

describe("evolu shard db subscriptions over real Evolu SQLite", () => {
  it("notifies and refreshes reads when a synced change arrives with an older timestamp", async () => {
    const relay = createInMemoryRelay();
    const baseTime = 1_700_000_050_000;
    const harness = createRealEvoluHarness({
      nowMs: baseTime,
      createWebSocket: relay.createWebSocket,
    });
    try {
      const appOwner = testAppOwner(21);
      const sharedShard = deriveShardOwner(appOwner, ["contacts", 0]);
      const device = await harness.openInstance({
        appOwner,
        withRelay: true,
      });
      const unuse = device.db.useOwner(sharedShard);

      const newerId = createIdFromString("contact/newer");
      const olderId = createIdFromString("contact/older");
      await Effect.runPromise(
        device.db.mutate([
          {
            kind: "upsert",
            table: "contact",
            owner: sharedShard,
            row: { id: newerId, name: "Newer" },
          },
        ]),
      );
      const [newerRow] = await Effect.runPromise(
        device.db.readTable("contact"),
      );
      expect(newerRow?.name).toBe("Newer");

      let contactEvents = 0;
      const stop = device.db.subscribe("contact", () => {
        contactEvents += 1;
      });
      await settle();
      expect(contactEvents).toBe(0);

      const protocolDeps = {
        ...testCreateDeps(),
        xChaCha20Poly1305: createXChaCha20Poly1305(),
      };
      // 1) Synced insert with a timestamp 30 seconds older than `newerRow`.
      const olderInsertFrames = createProtocolBroadcastMessagesFromCrdtMessages(
        protocolDeps,
      )(sharedShard, [
        {
          timestamp: createTimestamp({
            millis: Millis.orThrow(baseTime - 30_000),
            counter: Counter.orThrow(0),
          }),
          change: DbChange.orThrow({
            table: "contact",
            id: olderId,
            values: { name: "Older from sync" },
            isInsert: true,
            isDelete: false,
          }),
        },
      ]);
      for (const frame of olderInsertFrames) relay.deliver(frame);

      await waitFor(() => contactEvents >= 1);
      const afterInsert = await Effect.runPromise(
        device.db.readTable("contact"),
      );
      const syncedOlder = afterInsert.find((row) => row.id === olderId);
      expect(syncedOlder?.name).toBe("Older from sync");
      expect(syncedOlder !== undefined && newerRow !== undefined).toBe(true);
      if (syncedOlder && newerRow) {
        expect(syncedOlder.createdAt < newerRow.createdAt).toBe(true);
      }

      // 2) Give `newerId` a non-null `updatedAt`, then deliver a synced update
      // to `olderId` at a timestamp between `olderId.createdAt` and `newerRow`:
      // row count, max(createdAt), and max(updatedAt) all stay fixed, yet the
      // digest still fires.
      await Effect.runPromise(
        device.db.mutate([
          {
            kind: "update",
            table: "contact",
            owner: sharedShard,
            row: { id: newerId, name: "Newer edited" },
          },
        ]),
      );
      await waitFor(() => contactEvents >= 2);
      const readRawBounds = () =>
        device
          .rawSqlite()
          .prepare(
            `select count(*) as count, max("createdAt") as maxCreated, max("updatedAt") as maxUpdated from "contact"`,
          )
          .get();
      const boundsBefore = readRawBounds();
      expect(boundsBefore?.maxUpdated).not.toBeNull();

      contactEvents = 0;
      const olderUpdateFrames = createProtocolBroadcastMessagesFromCrdtMessages(
        protocolDeps,
      )(sharedShard, [
        {
          timestamp: createTimestamp({
            millis: Millis.orThrow(baseTime - 20_000),
            counter: Counter.orThrow(0),
          }),
          change: DbChange.orThrow({
            table: "contact",
            id: olderId,
            values: { lnAddress: "older@example.com" },
            isInsert: false,
            isDelete: null,
          }),
        },
      ]);
      for (const frame of olderUpdateFrames) relay.deliver(frame);

      await waitFor(() => contactEvents >= 1);
      expect(readRawBounds()).toEqual(boundsBefore);
      const afterUpdate = await Effect.runPromise(
        device.db.readTable("contact"),
      );
      expect(afterUpdate.find((row) => row.id === olderId)?.lnAddress).toBe(
        "older@example.com",
      );

      stop();
      unuse();
      await device.dispose();
    } finally {
      await harness.dispose();
    }
  });

  it("reads the highest value a column held, even one a newer write replaced", async () => {
    const relay = createInMemoryRelay();
    const baseTime = 1_700_000_050_000;
    const harness = createRealEvoluHarness({
      nowMs: baseTime,
      createWebSocket: relay.createWebSocket,
    });
    try {
      const appOwner = testAppOwner(22);
      const shard = deriveShardOwner(appOwner, ["messages", 0]);
      const otherShard = deriveShardOwner(appOwner, ["messages", 1]);
      const device = await harness.openInstance({ appOwner, withRelay: true });
      const unuse = device.db.useOwner(shard);
      const id = createIdFromString("conversation/c1");
      await Effect.runPromise(
        device.db.mutate([
          {
            kind: "upsert",
            table: "conversation",
            owner: shard,
            row: { id, kind: "direct", lastSeenAtSec: 90 },
          },
          {
            kind: "upsert",
            table: "conversation",
            owner: otherShard,
            row: { id, kind: "direct", lastSeenAtSec: 500 },
          },
        ]),
      );
      let events = 0;
      const stop = device.db.subscribe("conversation", () => {
        events += 1;
      });
      await settle();
      expect(events).toBe(0);
      const readHighest = () =>
        Effect.runPromise(
          device.db.readHighest("conversation", "lastSeenAtSec", [shard.id]),
        );
      expect([...(await readHighest())]).toEqual([[id, 90]]);

      // Another device's earlier, higher cursor arrives after the local write and loses last-writer-wins.
      const frames = createProtocolBroadcastMessagesFromCrdtMessages({
        ...testCreateDeps(),
        xChaCha20Poly1305: createXChaCha20Poly1305(),
      })(shard, [
        {
          timestamp: createTimestamp({
            millis: Millis.orThrow(baseTime - 10_000),
            counter: Counter.orThrow(0),
          }),
          change: DbChange.orThrow({
            table: "conversation",
            id,
            values: { lastSeenAtSec: 100 },
            isInsert: false,
            isDelete: null,
          }),
        },
      ]);
      for (const frame of frames) relay.deliver(frame);
      await waitFor(() => events >= 1);

      const copy = (
        await Effect.runPromise(device.db.readTable("conversation"))
      ).find((row) => row.ownerId === shard.id);
      expect(copy?.lastSeenAtSec).toBe(90);
      expect([...(await readHighest())]).toEqual([[id, 100]]);

      stop();
      unuse();
      await device.dispose();
    } finally {
      await harness.dispose();
    }
  });
  it("notifies and drops cached rows on deleteOwner of an older shard and detects rowid reuse", async () => {
    const harness = createRealEvoluHarness();
    try {
      const appOwner = testAppOwner(31);
      const shard0 = deriveShardOwner(appOwner, ["messages", 0]);
      const shard1 = deriveShardOwner(appOwner, ["messages", 1]);
      const instance = await harness.openInstance({ appOwner });

      const convId = createIdFromString("conv/1");
      await Effect.runPromise(
        instance.db.mutate([
          {
            kind: "upsert",
            table: "message",
            owner: shard0,
            row: {
              id: createIdFromString("msg/old"),
              conversationId: convId,
              direction: "in",
              content: "old shard",
              wrapId: "wrap-old",
              createdAtSec: 1700000001,
            },
          },
        ]),
      );
      await Effect.runPromise(
        instance.db.mutate([
          {
            kind: "upsert",
            table: "message",
            owner: shard1,
            row: {
              id: createIdFromString("msg/new"),
              conversationId: convId,
              direction: "in",
              content: "new shard",
              wrapId: "wrap-new",
              createdAtSec: 1700000002,
            },
          },
          {
            kind: "upsert",
            table: "contact",
            owner: shard1,
            row: { id: createIdFromString("contact/keep"), name: "Keep" },
          },
        ]),
      );
      // Warm readTable cache before deleting shard0.
      expect(
        await Effect.runPromise(instance.db.readTable("message")),
      ).toHaveLength(2);

      let messageEvents = 0;
      let contactEvents = 0;
      const stopMessage = instance.db.subscribe("message", () => {
        messageEvents += 1;
      });
      const stopContact = instance.db.subscribe("contact", () => {
        contactEvents += 1;
      });
      await settle();
      expect(messageEvents).toBe(0);
      expect(contactEvents).toBe(0);

      // Deleting shard0 leaves shard1's higher rowid/timestamp intact; count drops 2 -> 1.
      await Effect.runPromise(instance.db.deleteOwner(shard0));
      await waitFor(() => messageEvents >= 1);
      expect(contactEvents).toBe(0);
      expect(
        (await Effect.runPromise(instance.db.readTable("message"))).map(
          (row) => row.content,
        ),
      ).toEqual(["new shard"]);

      stopMessage();
      stopContact();

      // Test rowid reuse directly between two observed digests with the same count:
      // clear the remaining owner so SQLite restarts evolu_history rowids at 1,
      // write one message, snapshot the digest, delete and rewrite an equal-shape
      // message, then compare digests without observing the empty intermediate state.
      const capturedQueries: Array<{
        readonly sql: string;
        readonly parameters: SqliteQueryParameters;
      }> = [];
      const capturingDb = createEvoluShardDb(
        {
          ...instance.evolu,
          subscribeQuery: (query) => {
            const parsed = sqliteQueryStringToSqliteQuery(query);
            capturedQueries.push({
              sql: parsed.sql,
              parameters: parsed.parameters,
            });
            return () => () => {};
          },
        },
        { syncState: syncStore(), hasEvoluRelay: false },
      );
      capturingDb.subscribe("message", () => {})();
      const [digestQuery] = capturedQueries;
      if (!digestQuery) throw new Error("Expected subscribed digest query");
      const { sql, parameters } = digestQuery;
      const readDigest = () =>
        instance
          .rawSqlite()
          .prepare(sql)
          .get(...parameters.map(toSqliteInput));

      await Effect.runPromise(instance.db.deleteOwner(shard1));
      await Effect.runPromise(
        instance.db.mutate([
          {
            kind: "upsert",
            table: "message",
            owner: shard1,
            row: {
              id: createIdFromString("msg/before-reuse"),
              conversationId: convId,
              direction: "in",
              content: "before reuse",
              wrapId: "wrap-before",
              createdAtSec: 1700000003,
            },
          },
        ]),
      );
      const beforeReuse = readDigest();

      await Effect.runPromise(instance.db.deleteOwner(shard1));
      await Effect.runPromise(
        instance.db.mutate([
          {
            kind: "upsert",
            table: "message",
            owner: shard1,
            row: {
              id: createIdFromString("msg/after-reuse"),
              conversationId: convId,
              direction: "in",
              content: "after reuse",
              wrapId: "wrap-after",
              createdAtSec: 1700000004,
            },
          },
        ]),
      );
      const afterReuse = readDigest();

      expect(afterReuse?.count).toBe(beforeReuse?.count);
      expect(afterReuse?.rev).toBe(beforeReuse?.rev);
      expect(afterReuse?.ts).not.toEqual(beforeReuse?.ts);

      await instance.dispose();
    } finally {
      await harness.dispose();
    }
  });

  it("patches table, copies, and usage caches on local commits and external writes without waking unrelated tables", async () => {
    const harness = createRealEvoluHarness();
    try {
      const appOwner = testAppOwner(41);
      const instance = await harness.openInstance({ appOwner });
      const owner = appOwner;
      const contactId = createIdFromString("contact/alice");
      const settingId = createIdFromString("setting/theme");
      const convId = createIdFromString("conv/1");

      let contactEvents = 0;
      let messageEvents = 0;
      let settingEvents = 0;
      const stopContact = instance.db.subscribe("contact", () => {
        contactEvents += 1;
      });
      const stopMessage = instance.db.subscribe("message", () => {
        messageEvents += 1;
      });
      const stopSetting = instance.db.subscribe("setting", () => {
        settingEvents += 1;
      });

      // Warm table, per-id copies, and owner usage caches.
      expect(await Effect.runPromise(instance.db.readTable("contact"))).toEqual(
        [],
      );
      expect(
        await Effect.runPromise(instance.db.readCopies("setting", [settingId])),
      ).toEqual([]);
      const initialUsage = await Effect.runPromise(
        instance.db.ownerUsage(owner.id),
      );
      expect(initialUsage).toEqual({ mutations: 0, bytes: 0 });

      // Local insert via db.mutate: wakes only `contact`.
      await Effect.runPromise(
        instance.db.mutate([
          {
            kind: "upsert",
            table: "contact",
            owner,
            row: { id: contactId, name: "Alice" },
          },
        ]),
      );
      await waitFor(() => contactEvents === 1);
      expect(messageEvents).toBe(0);
      expect(settingEvents).toBe(0);
      const afterInsert = await Effect.runPromise(
        instance.db.readTable("contact"),
      );
      expect(afterInsert).toHaveLength(1);
      expect(afterInsert[0]?.name).toBe("Alice");
      // Local update patches in place and preserves createdAt.
      await Effect.runPromise(
        instance.db.mutate([
          {
            kind: "update",
            table: "contact",
            owner,
            row: { id: contactId, name: "Alice 2" },
          },
        ]),
      );
      await waitFor(() => contactEvents === 2);
      const afterUpdate = await Effect.runPromise(
        instance.db.readTable("contact"),
      );
      expect(afterUpdate[0]?.name).toBe("Alice 2");
      expect(afterUpdate[0]?.createdAt).toBe(afterInsert[0]?.createdAt);

      // Local write to `setting` updates copiesCache without waking `contact` or `message`.
      await Effect.runPromise(
        instance.db.mutate([
          {
            kind: "upsert",
            table: "setting",
            owner,
            row: { id: settingId, key: "theme", value: "dark" },
          },
        ]),
      );
      await waitFor(() => settingEvents === 1);
      expect(contactEvents).toBe(2);
      expect(messageEvents).toBe(0);
      const settingCopies = await Effect.runPromise(
        instance.db.readCopies("setting", [settingId]),
      );
      expect(settingCopies).toHaveLength(1);
      expect(settingCopies[0]?.value).toBe("dark");

      // Direct Evolu write (bypassing db.mutate) falls back to historyDelta and patches caches.
      await new Promise<void>((resolve, reject) => {
        Reflect.apply(instance.evolu.upsert, instance.evolu, [
          "message",
          {
            id: createIdFromString("msg/ext"),
            conversationId: convId,
            direction: "in",
            content: "external",
            wrapId: "wrap-ext",
            createdAtSec: 1700000100,
          },
          { owner, onSuccess: resolve, onError: reject },
        ]);
      });
      await waitFor(() => messageEvents === 1);
      expect(contactEvents).toBe(2);
      expect(settingEvents).toBe(1);
      const msgs = await Effect.runPromise(instance.db.readTable("message"));
      expect(msgs.map((m) => m.content)).toEqual(["external"]);

      // Incremental ownerUsage matches a fresh Evolu history aggregation.
      const cachedUsage = await Effect.runPromise(
        instance.db.ownerUsage(owner.id),
      );
      expect(cachedUsage.mutations).toBe(4);
      expect(cachedUsage.bytes).toBeGreaterThan(0);

      stopContact();
      stopMessage();
      stopSetting();
      await instance.dispose();
    } finally {
      await harness.dispose();
    }
  });

  it("filters subscribeWhere notifications so spent-only proof updates stay silent", async () => {
    const harness = createRealEvoluHarness();
    try {
      const appOwner = testAppOwner(42);
      const instance = await harness.openInstance({ appOwner });
      const owner = appOwner;
      const unspentId = createIdFromString("proof/u1");
      const spentId = createIdFromString("proof/s1");

      await Effect.runPromise(
        instance.db.mutate([
          {
            kind: "upsert",
            table: "cashuProof",
            owner,
            row: {
              id: unspentId,
              mint: "https://mint.example",
              unit: "sat",
              keysetId: "ks1",
              amount: 8,
              secret: "sec-u1",
              c: "c-u1",
              state: "ready",
            },
          },
          {
            kind: "upsert",
            table: "cashuProof",
            owner,
            row: {
              id: spentId,
              mint: "https://mint.example",
              unit: "sat",
              keysetId: "ks1",
              amount: 4,
              secret: "sec-s1",
              c: "c-s1",
              state: "spent",
            },
          },
        ]),
      );

      let whereEvents = 0;
      const stopWhere = instance.db.subscribeWhere(
        "cashuProof",
        "state",
        ["ready", "reserved", "pending_spend"],
        () => {
          whereEvents += 1;
        },
      );
      await settle();
      expect(whereEvents).toBe(0);

      // Updating an already-spent proof does not change the unspent set.
      await Effect.runPromise(
        instance.db.mutate([
          {
            kind: "update",
            table: "cashuProof",
            owner,
            row: { id: spentId, state: "spent" },
          },
        ]),
      );
      await settle();
      expect(whereEvents).toBe(0);

      // Marking the ready proof spent DOES change the unspent set.
      await Effect.runPromise(
        instance.db.mutate([
          {
            kind: "update",
            table: "cashuProof",
            owner,
            row: { id: unspentId, state: "spent" },
          },
        ]),
      );
      await waitFor(() => whereEvents === 1);
      expect(
        await Effect.runPromise(
          instance.db.readCopiesWhere("cashuProof", "state", [
            "ready",
            "reserved",
            "pending_spend",
          ]),
        ),
      ).toEqual([]);

      stopWhere();
      await instance.dispose();
    } finally {
      await harness.dispose();
    }
  });

  it("returns both cached and newly fetched ids when readCopies clears the per-id cache above its cap", async () => {
    const harness = createRealEvoluHarness();
    try {
      const appOwner = testAppOwner(43);
      const instance = await harness.openInstance({ appOwner });
      const cachedId = createIdFromString("setting/cached");
      const freshId = createIdFromString("setting/fresh");
      await Effect.runPromise(
        instance.db.mutate([
          {
            kind: "upsert",
            table: "setting",
            owner: appOwner,
            row: { id: cachedId, key: "cached", value: "1" },
          },
          {
            kind: "upsert",
            table: "setting",
            owner: appOwner,
            row: { id: freshId, key: "fresh", value: "2" },
          },
        ]),
      );

      // Fill the per-id copiesCache past its 2,000-entry cap with cachedId included.
      const fillerIds = Array.from({ length: 2001 }, (_, i) =>
        createIdFromString(`setting/miss-${i}`),
      );
      await Effect.runPromise(
        instance.db.readCopies("setting", [cachedId, ...fillerIds]),
      );

      const rows = await Effect.runPromise(
        instance.db.readCopies("setting", [cachedId, freshId]),
      );
      expect(rows.map((row) => row.key).sort()).toEqual(["cached", "fresh"]);

      // Concurrent read with one cached hit and one uncached miss survives mid-flight cache eviction.
      const uncachedId = createIdFromString("setting/uncached");
      await Effect.runPromise(
        instance.db.mutate([
          {
            kind: "upsert",
            table: "setting",
            owner: appOwner,
            row: { id: uncachedId, key: "uncached", value: "4" },
          },
        ]),
      );
      const [concurrentRows] = await Promise.all([
        Effect.runPromise(
          instance.db.readCopies("setting", [cachedId, uncachedId]),
        ),
        Effect.runPromise(instance.db.readCopies("setting", fillerIds)),
      ]);
      expect(concurrentRows.map((row) => row.key).sort()).toEqual([
        "cached",
        "uncached",
      ]);

      // A throwing subscriber does not fail a committed mutate or block sibling listeners.
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      let siblingFired = 0;
      const stopThrow = instance.db.subscribe("setting", () => {
        throw new Error("subscriber boom");
      });
      const stopSibling = instance.db.subscribe("setting", () => {
        siblingFired += 1;
      });
      try {
        await Effect.runPromise(
          instance.db.mutate([
            {
              kind: "update",
              table: "setting",
              owner: appOwner,
              row: { id: freshId, value: "3" },
            },
          ]),
        );
        expect(siblingFired).toBe(1);
      } finally {
        stopThrow();
        stopSibling();
        errorSpy.mockRestore();
      }

      await instance.dispose();
    } finally {
      await harness.dispose();
    }
  });
});
