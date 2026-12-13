import * as Ev from "@evolu/common";
import * as LF from "@evolu/common/local-first";
import { installPolyfills } from "@evolu/common/polyfills";
import { Effect } from "effect";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { Columns } from "../core";
import * as H from "../testing/helpers";
import * as ED from "./evoluShardDb";

installPolyfills();

const { runP, settle, syncStateOf, testAppOwner, testTransportId: tId } = H;
const idOf = Ev.createIdFromString;
const name = Ev.Name.orThrow("linky-test");
const syncStore = () => Ev.createStore<LF.SyncState | null>(null);
const waitFor = async (fn: () => boolean) => {
  for (const end = Date.now() + 2000; !fn(); ) {
    if (Date.now() > end) throw new Error("Timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
};
const m1 = Ev.Millis.orThrow(1);
const sqlOf = Ev.sqliteQueryStringToSqliteQuery;
const noop = () => {};

describe("evolu shard db", () => {
  it("validates batches, maps tombstones, omits undefined, normalizes timestamps, and gates sync", async () => {
    const muts: Array<{ kind: string; table: string; row: object }> = [];
    let rows: ReadonlyArray<Ev.Row> = [];
    let head = 0;
    let held: Promise<void> | null = null;
    let release = noop;
    const fresh: string[] = [];
    const rec =
      (kind: string) =>
      (table: string, row: Record<string, unknown>, o: Ev.MutationOptions) => {
        if (Object.values(row).includes(undefined)) throw new Error("undef");
        muts.push({ kind, table, row });
        queueMicrotask(() => o.onSuccess?.());
        return { id: row.id };
      };
    const stopOwner = vi.fn();
    const runtime: ED.EvoluRuntime = {
      name,
      loadQuery: (q, o) => {
        const { sql } = sqlOf(q);
        if (sql.includes(`from "evolu_history"`)) {
          const r = [{ id: "", rev: head, ts: new Uint8Array([head]) }];
          return (held ?? Promise.resolve()).then(() => r);
        }
        if (o?.cache === false) fresh.push(sql);
        return Promise.resolve(rows);
      },
      subscribeQuery: () => () => noop,
      upsert: rec("upsert"),
      update: rec("update"),
      getMutationSize: () => 1,
      useOwner: vi.fn(() => stopOwner),
      deleteOwner: () => Promise.resolve(Ev.ok()),
    };

    const syncState = syncStore();
    const mk = (hasEvoluRelay: boolean) =>
      ED.createEvoluShardDb(runtime, { syncState, hasEvoluRelay });
    const db = mk(true);
    const owner = testAppOwner();
    mk(false).useOwner(owner)();
    expect(runtime.useOwner).not.toHaveBeenCalled();
    const rel = db.useOwner(owner);
    rel();
    rel();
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
    const exp0 = {
      kind: "update",
      table: "contact",
      row: { id: cid, isDeleted: 1 },
    };
    expect(muts[0]).toEqual(exp0);
    muts.length = 0;
    const badB = [
      m("upsert", "setting", set("a")),
      m("upsert", "setting", set("b", "")),
    ];
    expect((await runP(Effect.result(db.mutate(badB))))._tag).toBe("Failure");
    expect(muts).toEqual([]);
    await runP(
      db.mutate([
        m("upsert", "setting", set("a")),
        m("update", "contact", { id: cid, name: undefined }),
      ]),
    );
    expect(muts.map((x) => x.row)).toEqual([set("a"), { id: cid }]);

    const at = "2026-01-01T00:00:00.000Z";
    const base = { id: "c1", ownerId: owner.id, updatedAt: at, isDeleted: 1 };
    rows = [{ ...base, createdAt: null }];
    expect(await runP(db.readTable("contact"))).toEqual([
      { ...base, createdAt: at },
    ]);

    const heard: string[] = [];
    db.subscribeOwnerSync(() => heard.push("synced"));
    const ts0 = LF.createInitialTimestamp(Ev.testCreateDeps());
    const skipped = [
      {
        type: "ProtocolChangeTooLargeError" as const,
        timestamp: ts0,
        size: Ev.PositiveInt.orThrow(100_000),
        at: m1,
      },
      {
        type: "DecryptWithXChaCha20Poly1305Error" as const,
        error: Ev.createUnknownError("bad"),
        at: m1,
      },
    ];
    for (const skippedError of skipped) {
      const rt: LF.SyncRoute = {
        type: "Settled",
        transportId: tId,
        skippedError,
        completeAt: null,
        lastSentAt: m1,
        lastReceivedAt: m1,
      };
      syncState.set(syncStateOf(name, [owner.id], rt));
      await settle();
      expect(db.isOwnerSynced(owner.id)).toBe(false);
    }

    held = new Promise((r) => void (release = () => ((held = null), r())));
    head += 1;
    syncState.set(syncStateOf(name, [owner.id]));
    await settle();
    expect(db.isOwnerSynced(owner.id)).toBe(false);
    expect(heard).toEqual([]);
    await runP(db.readTable("contact"));
    expect(fresh).toEqual([]);
    release();
    await settle();
    expect(db.isOwnerSynced(owner.id)).toBe(true);
    expect(heard).toEqual(["synced"]);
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
    const o = typeof a === "function" ? {} : a;
    const cb = typeof a === "function" ? a : b!;
    if (o.ifAvailable && held.has(k)) return cb(null);
    const s = o.signal;
    const err = () => s?.reason ?? new Error("aborted");
    for (let w = held.get(k); w; w = held.get(k)) {
      if (s?.aborted) throw err();
      await new Promise<void>((res, rej) => {
        const onA = () => rej(err());
        s?.addEventListener("abort", onA, { once: true });
        void w.then(() => (s?.removeEventListener("abort", onA), res()));
      });
    }
    if (s?.aborted) throw err();
    let rel = noop;
    held.set(k, new Promise<void>((r) => void (rel = r)));
    try {
      return await cb({ name: k, mode: o.mode ?? "exclusive" });
    } finally {
      held.delete(k);
      rel();
    }
  };
  return {
    request,
    query: () => {
      const h = [...held.keys()].map((n) => ({
        name: n,
        mode: "exclusive" as const,
      }));
      return Promise.resolve({ held: h, pending: [] });
    },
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
const openRealEvolu = async (base: number, appOwner: Ev.AppOwner) => {
  const url = Ev.WebSocketUrlFromString.orThrow("wss://relay.example");
  const ws = Ev.testCreateWebSocket({ isOpen: true });
  const runs: AsyncDisposable[] = [];
  const rawSql = new DatabaseSync(":memory:");
  const prep = (sql: string) => rawSql.prepare(sql);
  const ts = `"evolu_timestamp"`;
  const insQ = `insert or ignore into ${ts} ("ownerId", "t", "l") values (?, ?, ?)`;
  const cntQ = `select count(*) as n from ${ts} where "ownerId" = ?`;
  const atQ = `select "t" from ${ts} where "ownerId" = ? order by "t" limit 1 offset ?`;
  type V = SQLInputValue;
  rawSql.function("evolu_skiplist_insert", (o: V, t: V, l: V) =>
    prep(insQ).run(o, t, l).changes > 0 ? 1 : 0,
  );
  rawSql.function("evolu_skiplist_size", (o: V) =>
    Number(prep(cntQ).get(o)?.n ?? 0),
  );
  rawSql.function("evolu_skiplist_timestamp_at", (o: V, i: V) => {
    const t = prep(atQ).get(o, i)?.t;
    return t instanceof Uint8Array ? t : null;
  });
  const driver: Ev.SqliteDriver = {
    exec: (q) => execStmt(rawSql, q.sql, q.parameters),
    prepare: (sql) => ({
      exec: (p) => execStmt(rawSql, sql, p),
      [Symbol.dispose]: noop,
    }),
    iterate: (q, onRow) => {
      for (const r of prep(q.sql).iterate(...q.parameters.map(toInput)))
        if (!onRow(toRow(r))) break;
    },
    deleteDatabase: noop,
    export: () => new Uint8Array(),
    [Symbol.dispose]: noop,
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
    async (r) => (await r.ok(LF.initSharedWorker(sw.self)), r(Ev.waitForAbort)),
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
  const deps = LF.createEvoluDeps({
    ...common,
    createDbWorker,
    createStoredWorker: () => (sw.connect(), sw),
    getDevicePersistence: () => Promise.resolve("Persisted"),
    reloadApp: noop,
  });
  const mainRun = Ev.createRun({ ...common, ...deps });
  runs.push(mainRun);
  const evolu = await mainRun.ok(
    Ev.createEvolu(ED.LinkyEvoluSchema, {
      appName: Ev.AppName.orThrow("linky"),
      appOwner,
      indexes: ED.linkyIndexes,
      transports: [{ type: "WebSocket" as const, url }],
    }),
  );
  const db = ED.createEvoluShardDb(evolu, {
    syncState: deps.syncState,
    hasEvoluRelay: true,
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
  ) => {
    const timestamp = LF.createTimestamp({
      millis: Ev.Millis.orThrow(base - dt),
      counter: LF.Counter.orThrow(0),
    });
    const isDelete = isInsert ? false : null;
    const change = LF.DbChange.orThrow({
      table,
      id,
      values,
      isInsert,
      isDelete,
    });
    enc(owner, [{ timestamp, change }]).forEach((f) =>
      queueMicrotask(() => ws.message(url, f.slice().buffer)),
    );
  };
  const close = async () => {
    await evolu[Symbol.asyncDispose]();
    deps[Symbol.dispose]();
    await Promise.all(runs.map((r) => r[Symbol.asyncDispose]()));
    rawSql.close();
  };
  return { evolu, db, rawSql, send, close };
};

describe("evolu shard db over real Evolu SQLite", () => {
  it("handles older-timestamp sync, readHighest, deleteOwner, rowid reuse, external writes, subscribeWhere, and throwing subscribers", async () => {
    const appOwner = testAppOwner(21);
    const { evolu, db, rawSql, send, close } = await openRealEvolu(
      1_700_000_050_000,
      appOwner,
    );
    try {
      await runP(db.readTable("shardPointer"));
      const up = (table: string, owner: Ev.Owner, row: Columns) =>
        runP(db.mutate([{ kind: "upsert", table, owner, row }]));
      const upd = (table: string, owner: Ev.Owner, row: Columns) =>
        runP(db.mutate([{ kind: "update", table, owner, row }]));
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
      await up("contact", cShard, { id: newerId, name: "Newer" });
      const [newerRow] = await rdC();
      const counts = { message: 0, contact: 0, setting: 0, conversation: 0 };
      const watchTbls = [
        "message",
        "contact",
        "setting",
        "conversation",
      ] as const;
      for (const t of watchTbls)
        stops.push(db.subscribe(t, () => void (counts[t] += 1)));
      await settle();

      send(cShard, 30_000, "contact", olderId, { name: "Older" }, true);
      await waitFor(() => counts.contact >= 1);
      const older = (await rdC()).find((x) => x.id === olderId);
      expect(older?.name).toBe("Older");
      expect(older!.createdAt < newerRow!.createdAt).toBe(true);

      await upd("contact", cShard, { id: newerId, name: "Edited" });
      await waitFor(() => counts.contact >= 2);
      counts.contact = 0;
      send(cShard, 20_000, "contact", olderId, { lnAddress: "o@ex.com" });
      await waitFor(() => counts.contact >= 1);
      expect((await rdC()).find((x) => x.id === olderId)?.lnAddress).toBe(
        "o@ex.com",
      );

      const convId = idOf("conv/1");
      await up("conversation", s0, {
        id: convId,
        kind: "direct",
        lastSeenAtSec: 90,
      });
      await up("conversation", s1, {
        id: convId,
        kind: "direct",
        lastSeenAtSec: 500,
      });
      await settle();
      expect(await hi()).toEqual([[convId, 90]]);
      counts.conversation = 0;
      send(s0, 10_000, "conversation", convId, { lastSeenAtSec: 100 });
      await waitFor(() => counts.conversation >= 1);
      const convs = await runP(db.readTable("conversation"));
      expect(convs.find((x) => x.ownerId === s0.id)?.lastSeenAtSec).toBe(90);
      expect(await hi()).toEqual([[convId, 100]]);

      await up("message", s0, msg("m0", convId, "old", 1700000001));
      await up("message", s1, msg("m1", convId, "new", 1700000002));
      await settle();
      counts.message = counts.contact = 0;
      await runP(db.deleteOwner(s0));
      await waitFor(() => counts.message >= 1);
      expect(counts.contact).toBe(0);
      expect((await rdM()).map((x) => x.content)).toEqual(["new"]);

      const cap: ReturnType<typeof sqlOf>[] = [];
      const capEv: ED.EvoluRuntime = {
        ...evolu,
        subscribeQuery: (q) => (cap.push(sqlOf(q)), () => noop),
      };
      const noRel = { syncState: syncStore(), hasEvoluRelay: false };
      ED.createEvoluShardDb(capEv, noRel).subscribe("message", noop)();
      const digest = () =>
        rawSql.prepare(cap[0]!.sql).get(...cap[0]!.parameters.map(toInput));
      await runP(db.deleteOwner(s1));
      await up("message", s1, msg("r1", convId, "before", 1700000003));
      const d1 = digest();
      await runP(db.deleteOwner(s1));
      await up("message", s1, msg("r2", convId, "after", 1700000004));
      const d2 = digest();
      expect(d2?.rev).toBe(d1?.rev);
      expect(d2?.ts).not.toEqual(d1?.ts);

      const sid = idOf("s/theme");
      counts.message = counts.setting = 0;
      await up("setting", appOwner, { id: sid, key: "theme", value: "dark" });
      await waitFor(() => counts.setting === 1);
      const extMsg = msg("ext", convId, "external", 1700000100);
      await new Promise<void>((onSuccess, onError) => {
        const args = [
          "message",
          extMsg,
          { owner: appOwner, onSuccess, onError },
        ];
        Reflect.apply(evolu.upsert, evolu, args);
      });
      await waitFor(() => counts.message === 1);
      expect((await rdM()).map((x) => x.content)).toContain("external");
      expect((await runP(db.ownerUsage(appOwner.id))).mutations).toBe(2);

      const [u1, sp1] = [idOf("p/u1"), idOf("p/sp1")];
      await up("cashuProof", appOwner, proofRow("p/u1", "ready"));
      await up("cashuProof", appOwner, proofRow("p/sp1", "spent"));
      await up("cashuProof", cShard, proofRow("p/u1", "spent"));
      const loaded: number[] = [];
      const countEv: ED.EvoluRuntime = {
        ...evolu,
        loadQuery: async (q, o) => {
          const rs = await evolu.loadQuery(q, o);
          if (sqlOf(q).sql.includes('"cashuProof"')) loaded.push(rs.length);
          return rs;
        },
      };
      const flt = ED.createEvoluShardDb(countEv, noRel);
      const copies = await runP(
        flt.readCopiesWhere("cashuProof", "state", ["ready"]),
      );
      expect(copies.map((x) => x.state).sort()).toEqual(["ready", "spent"]);
      expect(loaded).toEqual([2]);

      let wEv = 0;
      const wSub = db.subscribeWhere(
        "cashuProof",
        "state",
        ["ready"],
        () => void (wEv += 1),
      );
      stops.push(wSub);
      await settle();
      await upd("cashuProof", appOwner, { id: sp1, state: "spent" });
      await settle();
      expect(wEv).toBe(0);
      await upd("cashuProof", appOwner, { id: u1, state: "spent" });
      await waitFor(() => wEv === 1);
      const left = await runP(
        db.readCopiesWhere("cashuProof", "state", ["ready"]),
      );
      expect(left).toEqual([]);

      const spy = vi.spyOn(console, "error").mockImplementation(noop);
      let sib = 0;
      stops.push(
        db.subscribe("setting", () => {
          throw new Error("boom");
        }),
        db.subscribe("setting", () => void (sib += 1)),
      );
      try {
        await upd("setting", appOwner, { id: sid, value: "light" });
        expect(sib).toBe(1);
      } finally {
        spy.mockRestore();
        stops.forEach((s) => s());
      }
    } finally {
      await close();
    }
  });
});
