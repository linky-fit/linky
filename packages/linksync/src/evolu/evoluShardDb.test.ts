import * as Ev from "@evolu/common";
import * as LF from "@evolu/common/local-first";
import { installPolyfills } from "@evolu/common/polyfills";
import { Effect } from "effect";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { Columns } from "../core";
import { testAppOwner } from "../testing/helpers";
import { createEvoluShardDb, type EvoluRuntime } from "./evoluShardDb";
import { LinkyEvoluSchema, linkyIndexes } from "./linkyEvoluSchema";

installPolyfills();

const idOf = Ev.createIdFromString;
const name = Ev.Name.orThrow("linky-test");
const syncStore = () => Ev.createStore<LF.SyncState | null>(null);
const settle = () => new Promise((r) => setTimeout(r, 0));
const waitFor = async (fn: () => boolean) => {
  for (const end = Date.now() + 2000; !fn(); ) {
    if (Date.now() > end) throw new Error("Timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
};
const runP = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(e);
const tId = idOf<"SyncTransport">("transport");
const m1 = Ev.Millis.orThrow(1);
const stateWith = (
  owners: ReadonlyArray<Ev.OwnerId>,
  route: LF.SyncRoute = {
    type: "Complete",
    transportId: tId,
    completeAt: m1,
    lastSentAt: m1,
    lastReceivedAt: null,
  },
): LF.SyncState => ({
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

describe("evolu shard db", () => {
  it("validates batches, maps tombstones, omits undefined, normalizes timestamps, and gates sync", async () => {
    const muts: Array<{
      kind: string;
      table: string;
      row: Record<string, unknown>;
    }> = [];
    let rows: ReadonlyArray<Ev.Row> = [];
    let head = 0;
    let held: Promise<void> | null = null;
    let release = () => {};
    const fresh: string[] = [];
    const rec =
      (kind: string) =>
      (
        table: string,
        row: Record<string, unknown>,
        opts: Ev.MutationOptions,
      ) => {
        if (Object.values(row).includes(undefined)) throw new Error("undef");
        muts.push({ kind, table, row });
        queueMicrotask(() => opts.onSuccess?.());
        return { id: row.id };
      };
    const stopOwner = vi.fn();
    const runtime: EvoluRuntime = {
      name,
      loadQuery: (q, opts) => {
        const { sql } = Ev.sqliteQueryStringToSqliteQuery(q);
        if (sql.includes(`from "evolu_history"`))
          return (held ?? Promise.resolve()).then(() => [
            { id: "", rev: head, ts: new Uint8Array([head]) },
          ]);
        if (opts?.cache === false) fresh.push(sql);
        return Promise.resolve(rows);
      },
      subscribeQuery: () => () => () => {},
      upsert: rec("upsert"),
      update: rec("update"),
      getMutationSize: () => 1,
      useOwner: vi.fn(() => stopOwner),
      deleteOwner: () => Promise.resolve(Ev.ok()),
    };

    const syncState = syncStore();
    const db = createEvoluShardDb(runtime, { syncState, hasEvoluRelay: true });
    const owner = testAppOwner();
    const offline = createEvoluShardDb(runtime, {
      syncState,
      hasEvoluRelay: false,
    });
    offline.useOwner(owner)();
    expect(runtime.useOwner).not.toHaveBeenCalled();
    const releaseOwner = db.useOwner(owner);
    releaseOwner();
    releaseOwner();
    expect(stopOwner).toHaveBeenCalledOnce();
    const cid = idOf("contact/c1");
    const set = (k: string, value = "v") => ({
      id: idOf(`setting/${k}`),
      key: k,
      value,
    });
    const m = (
      kind: "upsert" | "update",
      table: string,
      row: Columns & { isDeleted?: boolean },
    ) => ({ kind, table, owner, row });

    await runP(
      db.mutate([m("update", "contact", { id: cid, isDeleted: true })]),
    );
    expect(muts[0]).toEqual({
      kind: "update",
      table: "contact",
      row: { id: cid, isDeleted: 1 },
    });
    muts.length = 0;
    const bad = await runP(
      Effect.result(
        db.mutate([
          m("upsert", "setting", set("a")),
          m("upsert", "setting", set("b", "")),
        ]),
      ),
    );
    expect([bad._tag, muts]).toEqual(["Failure", []]);
    await runP(
      db.mutate([
        m("upsert", "setting", set("a")),
        m("update", "contact", { id: cid, name: undefined }),
      ]),
    );
    expect(muts.map((x) => x.row)).toEqual([set("a"), { id: cid }]);

    const at = "2026-01-01T00:00:00.000Z";
    rows = [
      {
        id: "c1",
        ownerId: owner.id,
        createdAt: null,
        updatedAt: at,
        isDeleted: 1,
      },
    ];
    expect(await runP(db.readTable("contact"))).toEqual([
      {
        id: "c1",
        ownerId: owner.id,
        createdAt: at,
        updatedAt: at,
        isDeleted: 1,
      },
    ]);

    const heard: string[] = [];
    db.subscribeOwnerSync(() => heard.push("synced"));
    for (const skippedError of [
      {
        type: "ProtocolChangeTooLargeError" as const,
        timestamp: LF.createInitialTimestamp(Ev.testCreateDeps()),
        size: Ev.PositiveInt.orThrow(100_000),
        at: m1,
      },
      {
        type: "DecryptWithXChaCha20Poly1305Error" as const,
        error: Ev.createUnknownError("bad"),
        at: m1,
      },
    ]) {
      syncState.set(
        stateWith([owner.id], {
          type: "Settled",
          transportId: tId,
          skippedError,
          completeAt: null,
          lastSentAt: m1,
          lastReceivedAt: m1,
        }),
      );
      await settle();
      expect(db.isOwnerSynced(owner.id)).toBe(false);
    }

    held = new Promise((r) => void (release = () => ((held = null), r())));
    head += 1;
    syncState.set(stateWith([owner.id]));
    await settle();
    expect([db.isOwnerSynced(owner.id), heard]).toEqual([false, []]);
    await runP(db.readTable("contact"));
    expect(fresh).toEqual([]);
    release();
    await settle();
    expect([db.isOwnerSynced(owner.id), heard]).toEqual([true, ["synced"]]);
    await runP(db.readTable("contact"));
    expect(fresh).toEqual(['select * from "contact"']);
  });
});

const toInput = (v: Ev.SqliteValue): SQLInputValue => v;
const toRow = (rec: Record<string, unknown>): Ev.SqliteRow =>
  Object.fromEntries(
    Object.entries(rec).flatMap<[string, Ev.SqliteValue]>(([k, v]) =>
      v === null || typeof v === "string" || v instanceof Uint8Array
        ? [[k, v]]
        : typeof v === "number" || typeof v === "bigint"
          ? [[k, Ev.FiniteNumber.orThrow(Number(v))]]
          : [],
    ),
  );
const execStmt = (
  db: DatabaseSync,
  sql: string,
  p: Ev.SqliteQueryParameters,
) => {
  const st = db.prepare(sql);
  const b = p.map(toInput);
  return st.columns().length
    ? { rows: st.all(...b).map(toRow), changes: 0 }
    : { rows: [], changes: Number(st.run(...b).changes) };
};

const createLockManager = (): Ev.LockManagerDep["lockManager"] => {
  const held = new Map<string, Promise<void>>();
  const request: Ev.LockManagerDep["lockManager"]["request"] = async <T>(
    k: string,
    a: LockOptions | ((l: Lock | null) => Promise<T> | T),
    b?: (l: Lock | null) => Promise<T> | T,
  ): Promise<T> => {
    const opts = typeof a === "function" ? {} : a;
    const cb = typeof a === "function" ? a : b!;
    if (opts.ifAvailable && held.has(k)) return cb(null);
    const s = opts.signal;
    for (let w = held.get(k); w; w = held.get(k)) {
      if (s?.aborted) throw s.reason ?? new Error("aborted");
      await new Promise<void>((res, rej) => {
        const onA = () => rej(s?.reason ?? new Error("aborted"));
        s?.addEventListener("abort", onA, { once: true });
        void w.then(() => (s?.removeEventListener("abort", onA), res()));
      });
    }
    if (s?.aborted) throw s.reason ?? new Error("aborted");
    let rel!: () => void;
    held.set(k, new Promise<void>((r) => void (rel = r)));
    try {
      return await cb({ name: k, mode: opts.mode ?? "exclusive" });
    } finally {
      held.delete(k);
      rel();
    }
  };
  return {
    request,
    query: () =>
      Promise.resolve({
        held: [...held.keys()].map((n) => ({
          name: n,
          mode: "exclusive" as const,
        })),
        pending: [],
      }),
  };
};

const msg = (
  id: string,
  conversationId: string,
  content: string,
  sec: number,
) => ({
  id: idOf(id),
  conversationId,
  direction: "in",
  content,
  wrapId: `wrap-${id}`,
  createdAtSec: sec,
});
const proofRow = (id: string, state: string) => ({
  id: idOf(id),
  mint: "https://m.ex",
  unit: "sat",
  keysetId: "k1",
  amount: 8,
  secret: `s-${id}`,
  c: `c-${id}`,
  state,
});

describe("evolu shard db over real Evolu SQLite", () => {
  it("handles older-timestamp sync, readHighest, deleteOwner, rowid reuse, external writes, subscribeWhere, and throwing subscribers", async () => {
    const base = 1_700_000_050_000;
    const url = Ev.WebSocketUrlFromString.orThrow("wss://relay.example");
    const ws = Ev.testCreateWebSocket({ isOpen: true });
    const runs: Array<AsyncDisposable> = [];
    const rawSql = new DatabaseSync(":memory:");
    const prep = (sql: string) => rawSql.prepare(sql);
    rawSql.function(
      "evolu_skiplist_insert",
      (o: SQLInputValue, t: SQLInputValue, l: SQLInputValue) =>
        prep(
          `insert or ignore into "evolu_timestamp" ("ownerId", "t", "l") values (?, ?, ?)`,
        ).run(o, t, l).changes > 0
          ? 1
          : 0,
    );
    rawSql.function("evolu_skiplist_size", (o: SQLInputValue) =>
      Number(
        prep(
          `select count(*) as n from "evolu_timestamp" where "ownerId" = ?`,
        ).get(o)?.n ?? 0,
      ),
    );
    rawSql.function(
      "evolu_skiplist_timestamp_at",
      (o: SQLInputValue, i: SQLInputValue) => {
        const t = prep(
          `select "t" from "evolu_timestamp" where "ownerId" = ? order by "t" limit 1 offset ?`,
        ).get(o, i)?.t;
        return t instanceof Uint8Array ? t : null;
      },
    );
    const driver: Ev.SqliteDriver = {
      exec: (q) => execStmt(rawSql, q.sql, q.parameters),
      prepare: (sql) => ({
        exec: (p) => execStmt(rawSql, sql, p),
        [Symbol.dispose]: () => {},
      }),
      iterate: (q, onRow) => {
        for (const r of rawSql
          .prepare(q.sql)
          .iterate(...q.parameters.map(toInput)))
          if (!onRow(toRow(r))) break;
      },
      deleteDatabase: () => {},
      export: () => new Uint8Array(),
      [Symbol.dispose]: () => {},
    };
    const common = {
      ...Ev.testCreateDeps(),
      time: Ev.testCreateTime({ startAt: Ev.Millis.orThrow(base) }),
      consoleStoreOutputEntry: Ev.createStore(null),
      createMessageChannel: Ev.testCreateMessageChannel,
      createMessagePort: Ev.testCreateMessagePort,
      createBroadcastChannel: Ev.testCreateBroadcastChannel,
      lockManager: createLockManager(),
    };
    const sw = Ev.testCreateSharedWorker<
      LF.SharedWorkerInput,
      LF.SharedWorkerOutput
    >();
    const swRun = Ev.createRun({ ...common, createWebSocket: ws });
    runs.push(swRun);
    void swRun(
      async (r) => (
        await r.ok(LF.initSharedWorker(sw.self)),
        r(Ev.waitForAbort)
      ),
    );
    const createDbWorker = () =>
      Ev.createWorker<LF.DbWorkerInit>((self) => {
        const r = Ev.createRun({
          ...common,
          createSqliteDriver: () => () => Promise.resolve(Ev.ok(driver)),
          deleteDatabaseFiles: () => () => Promise.resolve(Ev.ok()),
        });
        runs.push(r);
        void r(LF.startDbWorker(self));
      });
    const enc = LF.createProtocolBroadcastMessagesFromCrdtMessages({
      ...Ev.testCreateDeps(),
      xChaCha20Poly1305: Ev.createXChaCha20Poly1305(),
    });
    const send = (
      owner: Ev.ShardOwner,
      dt: number,
      table: string,
      id: string,
      values: Record<string, string | number | null>,
      isInsert = false,
    ) =>
      enc(owner, [
        {
          timestamp: LF.createTimestamp({
            millis: Ev.Millis.orThrow(base - dt),
            counter: LF.Counter.orThrow(0),
          }),
          change: LF.DbChange.orThrow({
            table,
            id,
            values,
            isInsert,
            isDelete: isInsert ? false : null,
          }),
        },
      ]).forEach((f) =>
        queueMicrotask(() => ws.message(url, f.slice().buffer)),
      );

    try {
      const appOwner = testAppOwner(21);
      const deps = LF.createEvoluDeps({
        ...common,
        createDbWorker,
        createStoredWorker: () => (sw.connect(), sw),
        getDevicePersistence: () => Promise.resolve("Persisted"),
        reloadApp: () => {},
      });
      const r = Ev.createRun({ ...common, ...deps });
      runs.push(r);
      const evolu = await r.ok(
        Ev.createEvolu(LinkyEvoluSchema, {
          appName: Ev.AppName.orThrow("linky"),
          appOwner,
          indexes: linkyIndexes,
          transports: [{ type: "WebSocket" as const, url }],
        }),
      );
      const db = createEvoluShardDb(evolu, {
        syncState: deps.syncState,
        hasEvoluRelay: true,
      });
      await runP(db.readTable("shardPointer"));
      const mut = (
        kind: "upsert" | "update",
        table: string,
        owner: Ev.Owner,
        row: Columns & { isDeleted?: boolean },
      ) => runP(db.mutate([{ kind, table, owner, row }]));
      const cShard = Ev.deriveShardOwner(appOwner, ["contacts", 0]);
      const s0 = Ev.deriveShardOwner(appOwner, ["messages", 0]);
      const s1 = Ev.deriveShardOwner(appOwner, ["messages", 1]);
      const stops = [db.useOwner(cShard), db.useOwner(s0)];
      const rdC = () => runP(db.readTable("contact"));
      const rdM = () => runP(db.readTable("message"));
      const hi = () =>
        runP(db.readHighest("conversation", "lastSeenAtSec", [s0.id])).then(
          (x) => [...x],
        );

      const [newerId, olderId] = [idOf("contact/newer"), idOf("contact/older")];
      await mut("upsert", "contact", cShard, { id: newerId, name: "Newer" });
      const [newerRow] = await rdC();
      const counts = { message: 0, contact: 0, setting: 0, conversation: 0 };
      for (const t of [
        "message",
        "contact",
        "setting",
        "conversation",
      ] as const)
        stops.push(db.subscribe(t, () => void (counts[t] += 1)));
      await settle();

      send(cShard, 30_000, "contact", olderId, { name: "Older" }, true);
      await waitFor(() => counts.contact >= 1);
      const older = (await rdC()).find((r) => r.id === olderId);
      expect([older?.name, older!.createdAt < newerRow!.createdAt]).toEqual([
        "Older",
        true,
      ]);

      await mut("update", "contact", cShard, { id: newerId, name: "Edited" });
      await waitFor(() => counts.contact >= 2);
      counts.contact = 0;
      send(cShard, 20_000, "contact", olderId, { lnAddress: "o@ex.com" });
      await waitFor(() => counts.contact >= 1);
      expect((await rdC()).find((r) => r.id === olderId)?.lnAddress).toBe(
        "o@ex.com",
      );

      const convId = idOf("conv/1");
      await mut("upsert", "conversation", s0, {
        id: convId,
        kind: "direct",
        lastSeenAtSec: 90,
      });
      await mut("upsert", "conversation", s1, {
        id: convId,
        kind: "direct",
        lastSeenAtSec: 500,
      });
      await settle();
      expect(await hi()).toEqual([[convId, 90]]);
      counts.conversation = 0;
      send(s0, 10_000, "conversation", convId, { lastSeenAtSec: 100 });
      await waitFor(() => counts.conversation >= 1);
      expect(
        (await runP(db.readTable("conversation"))).find(
          (x) => x.ownerId === s0.id,
        )?.lastSeenAtSec,
      ).toBe(90);
      expect(await hi()).toEqual([[convId, 100]]);

      await mut("upsert", "message", s0, msg("m0", convId, "old", 1700000001));
      await mut("upsert", "message", s1, msg("m1", convId, "new", 1700000002));
      await settle();
      counts.message = counts.contact = 0;
      await runP(db.deleteOwner(s0));
      await waitFor(() => counts.message >= 1);
      expect([counts.contact, (await rdM()).map((x) => x.content)]).toEqual([
        0,
        ["new"],
      ]);

      const captured: Array<{
        sql: string;
        parameters: Ev.SqliteQueryParameters;
      }> = [];
      createEvoluShardDb(
        {
          ...evolu,
          subscribeQuery: (q) => (
            captured.push(Ev.sqliteQueryStringToSqliteQuery(q)),
            () => () => {}
          ),
        },
        { syncState: syncStore(), hasEvoluRelay: false },
      ).subscribe("message", () => {})();
      const digest = () =>
        rawSql
          .prepare(captured[0]!.sql)
          .get(...captured[0]!.parameters.map(toInput));
      await runP(db.deleteOwner(s1));
      await mut(
        "upsert",
        "message",
        s1,
        msg("r1", convId, "before", 1700000003),
      );
      const d1 = digest();
      await runP(db.deleteOwner(s1));
      await mut(
        "upsert",
        "message",
        s1,
        msg("r2", convId, "after", 1700000004),
      );
      const d2 = digest();
      expect(d2?.rev).toBe(d1?.rev);
      expect(d2?.ts).not.toEqual(d1?.ts);

      const sid = idOf("s/theme");
      counts.message = counts.setting = 0;
      await mut("upsert", "setting", appOwner, {
        id: sid,
        key: "theme",
        value: "dark",
      });
      await waitFor(() => counts.setting === 1);
      await new Promise<void>((onSuccess, onError) =>
        Reflect.apply(evolu.upsert, evolu, [
          "message",
          msg("ext", convId, "external", 1700000100),
          { owner: appOwner, onSuccess, onError },
        ]),
      );
      await waitFor(() => counts.message === 1);
      expect((await rdM()).map((x) => x.content)).toContain("external");
      expect((await runP(db.ownerUsage(appOwner.id))).mutations).toBe(2);

      const [u1, sp1] = [idOf("p/u1"), idOf("p/sp1")];
      await mut("upsert", "cashuProof", appOwner, proofRow("p/u1", "ready"));
      await mut("upsert", "cashuProof", appOwner, proofRow("p/sp1", "spent"));
      await mut("upsert", "cashuProof", cShard, proofRow("p/u1", "spent"));
      const loaded: number[] = [];
      const filtered = createEvoluShardDb(
        {
          ...evolu,
          loadQuery: async (q, opts) => {
            const rows = await evolu.loadQuery(q, opts);
            if (
              Ev.sqliteQueryStringToSqliteQuery(q).sql.includes('"cashuProof"')
            )
              loaded.push(rows.length);
            return rows;
          },
        },
        { syncState: syncStore(), hasEvoluRelay: false },
      );
      const copies = await runP(
        filtered.readCopiesWhere("cashuProof", "state", ["ready"]),
      );
      expect(copies.map((r) => r.state).sort()).toEqual(["ready", "spent"]);
      expect(loaded).toEqual([2]);

      let wEv = 0;
      stops.push(
        db.subscribeWhere(
          "cashuProof",
          "state",
          ["ready"],
          () => void (wEv += 1),
        ),
      );
      await settle();
      await mut("update", "cashuProof", appOwner, { id: sp1, state: "spent" });
      await settle();
      expect(wEv).toBe(0);
      await mut("update", "cashuProof", appOwner, { id: u1, state: "spent" });
      await waitFor(() => wEv === 1);
      expect(
        await runP(db.readCopiesWhere("cashuProof", "state", ["ready"])),
      ).toEqual([]);

      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      let sib = 0;
      stops.push(
        db.subscribe("setting", () => {
          throw new Error("boom");
        }),
        db.subscribe("setting", () => void (sib += 1)),
      );
      try {
        await mut("update", "setting", appOwner, { id: sid, value: "light" });
        expect(sib).toBe(1);
      } finally {
        spy.mockRestore();
        stops.forEach((s) => s());
      }
      await evolu[Symbol.asyncDispose]();
      deps[Symbol.dispose]();
    } finally {
      await Promise.all(runs.map((r) => r[Symbol.asyncDispose]()));
      rawSql.close();
    }
  });
});
