import type { Owner } from "@evolu/common";
import { Effect } from "effect";
import * as H from "../testing/helpers";
import { ShardDbError, type Columns } from "./db";
import { createShardStore, shardPointerId } from "./shardStore";

const { run, runP, settle, testAppOwner: appO, tick, toyScopes, toyStore } = H;
type TS = ReturnType<typeof toyStore>["store"];
type TDb = ReturnType<typeof toyStore>["db"];
type Sc = "chats" | "notes";
type Opts = Parameters<
  typeof createShardStore<H.ToySchema, typeof toyScopes>
>[0];

const note = (id: string, title = `title ${id}`) => ({ id, title });
const sid = (s: TS, sc: Sc, i: number) => s.shardOwner(sc, i).id;
const up = (db: TDb, table: string, owner: Owner, row: Columns) =>
  run(db.mutate([{ kind: "upsert", table, owner, row }]));
const del = (db: TDb, table: string, owner: Owner, id: string) =>
  run(
    db.mutate([{ kind: "update", table, owner, row: { id, isDeleted: true } }]),
  );
const mkS = (db: TDb, appOwner = appO(), extra: Partial<Opts> = {}) =>
  createShardStore<H.ToySchema, typeof toyScopes>({
    db,
    appOwner,
    scopes: toyScopes,
    ...extra,
  });
const memRet = () => {
  const saved = new Map<string, number>();
  const get = (s: string) => saved.get(s);
  const set = (s: string, i: number) => void saved.set(s, i);
  return { saved, retention: { get, set } };
};
const setPtr = (
  db: TDb,
  o: Owner,
  scope: string,
  index: number,
  at?: number,
) => {
  const id = shardPointerId(scope);
  up(db, "shardPointer", o, {
    id,
    scope,
    index,
    ...(at !== undefined && { rotatedAtMs: at }),
  });
};
const vis = (s: TS, sc: Sc) => run(s.visibleShards(sc)).map((x) => x.index);
const ids = (s: TS, sc: Sc) =>
  (sc === "notes" ? run(s.rows("notes", "note")) : run(s.rows("chats", "chat")))
    .map((r) => r.id)
    .sort();
const fin = (db: TDb, xs: ReadonlyArray<Owner["id"]>) =>
  xs.forEach((id) => db.finishSync(id));
const pausePtrs = (db: TDb, cond: () => boolean, snap = false) => {
  let on = false;
  let rel = () => {};
  const wrapped: TDb = {
    ...db,
    readTable: (t) => {
      if (t !== "shardPointer" || !on || !cond()) return db.readTable(t);
      on = false;
      const stale = snap ? run(db.readTable(t)) : null;
      return Effect.callback((res) => {
        rel = () => res(stale ? Effect.succeed(stale) : db.readTable(t));
      });
    },
  };
  return { db: wrapped, arm: () => void (on = true), release: () => rel() };
};

describe("shard store", () => {
  it("writes to active shard, copies forward, tombstones, merges highest-first, isolates foreign, and rotates on bytes", () => {
    const { db, store: s } = toyStore();
    const ins = (r: { id: string; title: string; body?: string }) =>
      run(s.insert("notes", "note", r));
    const rdN = () => run(db.readTable("note"));
    ins({ ...note("a"), body: "old" });
    run(s.rotate("notes"));
    ins(note("b"));
    const [s0, s1] = [0, 1].map((i) => sid(s, "notes", i));
    const owners = new Map(rdN().map((r) => [r.id, r.ownerId]));
    expect([owners.get("a"), owners.get("b")]).toEqual([s0, s1]);

    run(s.update("notes", "note", "a", { title: "renamed" }));
    const aRows = rdN().filter((r) => r.id === "a");
    const a0 = aRows.find((r) => r.ownerId === s0);
    const a1 = aRows.find((r) => r.ownerId === s1);
    const liveA = run(s.rows("notes", "note")).find((r) => r.id === "a");
    expect(a0).toMatchObject({ title: "title a", isDeleted: 1 });
    expect(a1).toMatchObject({
      title: "renamed",
      body: "old",
      isDeleted: null,
    });
    expect(liveA).toMatchObject({ title: "renamed", ownerId: s1 });

    run(s.rotate("notes"));
    run(s.remove("notes", "note", "b"));
    expect(rdN().filter((r) => r.id === "b")).toMatchObject([
      { isDeleted: 1, ownerId: s1 },
    ]);
    expect(ids(s, "notes")).toEqual(["a"]);

    const foreign = appO(9);
    up(db, "note", s.shardOwner("notes", 2), note("m", "new"));
    up(db, "note", s.shardOwner("notes", 0), note("m", "old"));
    up(db, "note", foreign, note("x"));
    const mRow = run(s.rows("notes", "note")).find((r) => r.id === "m");
    expect(mRow?.title).toBe("new");
    expect(run(s.foreignRows("note", foreign.id)).length).toBe(1);
    ins(note("big", "x".repeat(1_000)));
    expect(run(s.maybeRotate("notes"))).toEqual({
      rotated: false,
      reason: "cooldown",
    });
    tick(1_000);
    expect(run(s.maybeRotate("notes"))).toMatchObject({ rotated: true });
  });

  it("keeps shards until explicit forget, persists across reloads, and handles midway failure", () => {
    const { db, store: s, appOwner: o } = toyStore();
    run(s.reconcileSync());
    for (const id of ["s0", "s1", "s2"]) {
      run(s.insert("chats", "chat", { id, text: id }));
      run(s.rotate("chats"));
      run(s.rotate("notes"));
    }
    run(s.reconcileSync());
    expect(db.usedOwners()).toContain(sid(s, "chats", 0));
    expect(run(s.forget("notes"))).toEqual([]);

    const { saved, retention } = memRet();
    const sh1 = sid(s, "chats", 1);
    let fail1 = true;
    const err = new ShardDbError({
      table: "owner",
      message: "DatabaseHeldError",
    });
    const flaky: TDb = {
      ...db,
      deleteOwner: (ow) =>
        fail1 && ow.id === sh1 ? Effect.fail(err) : db.deleteOwner(ow),
    };
    const [a, b] = [mkS(flaky, o, { retention }), mkS(flaky, o, { retention })];
    run(a.reconcileSync());
    run(b.reconcileSync());
    let changed = 0;
    a.subscribe("chats", () => void (changed += 1));

    expect(run(Effect.result(a.forget("chats")))._tag).toBe("Failure");
    expect(saved.get("chats")).toBe(1);
    expect(vis(a, "chats")).toEqual([1, 2, 3]);
    expect(vis(b, "chats")).toEqual([1, 2, 3]);
    expect(ids(a, "chats")).toEqual(["s1", "s2"]);
    expect(ids(b, "chats")).toEqual(["s1", "s2"]);

    fail1 = false;
    expect(run(a.forget("chats"))).toEqual([{ scope: "chats", index: 1 }]);
    expect(changed).toBeGreaterThanOrEqual(1);
    expect(saved.get("chats")).toBe(2);
    expect(vis(b, "chats")).toEqual([2, 3]);
    expect(ids(b, "chats")).toEqual(["s2"]);
    expect(ids(mkS(db, o, { retention }), "chats")).toEqual(["s2"]);
    expect(run(a.forget("chats"))).toEqual([]);
    const used = new Set(db.usedOwners());
    const hasUsed = [0, 1, 2, 3].map((i) => used.has(sid(a, "chats", i)));
    expect(hasUsed).toEqual([false, false, true, true]);
    const fresh: TDb = {
      ...db,
      readTable: (t) =>
        t === "shardPointer" ? db.readTable(t) : Effect.succeed([]),
    };
    expect(vis(mkS(fresh, o), "chats")).toEqual([2, 3]);
  });

  it("holds writes until hydrated, hydrates returning devices newest-first, and guards against stale pointers and sibling forgets", async () => {
    const t1 = toyStore(appO(), {
      holdSync: true,
      holdWritesUntilHydrated: true,
    });
    run(t1.store.reconcileSync());
    const w = runP(t1.store.insert("chats", "chat", { id: "c1", text: "hi" }));
    await settle();
    expect(run(t1.db.readTable("chat"))).toEqual([]);
    setPtr(t1.db, t1.appOwner, "chats", 3);
    t1.db.finishSync(t1.appOwner.id);
    fin(
      t1.db,
      run(t1.store.syncOwners()).map((x) => x.id),
    );
    await w;
    const cOwners = run(t1.db.readTable("chat")).map((r) => r.ownerId);
    expect(cOwners).toEqual([sid(t1.store, "chats", 3)]);

    const o2 = appO(2);
    const t2 = toyStore(o2, { holdSync: true });
    setPtr(t2.db, o2, "notes", 4);
    up(t2.db, "note", t2.store.shardOwner("notes", 0), {
      id: "n0",
      body: "old",
    });
    const ret = mkS(t2.db, o2);
    run(ret.reconcileSync());
    const has2 = (i: number) =>
      t2.db.usedOwners().includes(sid(ret, "notes", i));
    expect([0, 1, 2, 3, 4].map(has2)).toEqual([
      false,
      false,
      false,
      true,
      true,
    ]);
    fin(
      t2.db,
      run(ret.hydrationOwners()).map((x) => x.id),
    );
    await settle();
    expect(await runP(ret.hydrated)).toBe(true);
    expect([0, 1, 2].map(has2)).toEqual([true, true, true]);

    const o1 = appO();
    const t3 = toyStore(o1, { holdSync: true });
    setPtr(t3.db, o1, "notes", 4);
    const p1 = pausePtrs(t3.db, () => !t3.db.isOwnerSynced(o1.id), true);
    const s3 = mkS(p1.db, o1);
    run(s3.reconcileSync());
    p1.arm();
    const first = runP(s3.hydrated);
    await settle();
    setPtr(t3.db, o1, "notes", 7);
    const sh3 = [
      sid(s3, "chats", 0),
      sid(s3, "notes", 3),
      sid(s3, "notes", 4),
      o1.id,
    ];
    fin(t3.db, sh3);
    p1.release();
    expect([await first, await runP(s3.hydrated)]).toEqual([false, false]);
    fin(
      t3.db,
      [5, 6, 7].map((i) => sid(s3, "notes", i)),
    );
    expect(await runP(s3.hydrated)).toBe(true);

    const { retention } = memRet();
    const { db, store: tabA } = toyStore(o1, { retention });
    run(tabA.insert("chats", "chat", { id: "c0", text: "old" }));
    run(tabA.rotate("chats"));
    run(tabA.rotate("chats"));
    const p2 = pausePtrs(db, () => true);
    const tabB = mkS(p2.db, o1, { retention });
    run(tabB.reconcileSync());
    setPtr(db, o1, "notes", 0);
    p2.arm();
    const rec = runP(tabB.reconcileSync());
    await settle();
    expect(run(tabA.forget("chats"))).toEqual([{ scope: "chats", index: 0 }]);
    p2.release();
    await rec;
    expect(db.usedOwners()).not.toContain(sid(tabB, "chats", 0));
  });

  it("holds active floor, repairs reset pointers, scopes subscriptions, and ingests legacy rows idempotently", async () => {
    const t1 = toyStore();
    setPtr(t1.db, t1.appOwner, "notes", 2);
    run(t1.store.insert("notes", "note", note("a")));
    setPtr(t1.db, t1.appOwner, "notes", 1);
    expect(ids(t1.store, "notes")).toEqual(["a"]);
    run(t1.store.insert("notes", "note", note("b")));
    const bOwner = run(t1.db.readTable("note")).find(
      (r) => r.id === "b",
    )?.ownerId;
    expect(bOwner).toBe(sid(t1.store, "notes", 2));
    const rep1 = await runP(t1.store.repairPointers());
    expect(rep1).toEqual([{ scope: "notes", from: 1, to: 2 }]);

    const t2 = toyStore();
    for (const i of [0, 1, 2, 3])
      up(t2.db, "note", t2.store.shardOwner("notes", i), note(`n${i}`));
    del(t2.db, "note", t2.store.shardOwner("notes", 3), "n3");
    setPtr(t2.db, t2.appOwner, "notes", 3, 1);
    setPtr(t2.db, t2.appOwner, "notes", 0);
    run(t2.store.reconcileSync());
    const rep2 = await runP(t2.store.repairPointers());
    expect(rep2).toEqual([{ scope: "notes", from: 0, to: 3 }]);
    expect(run(t2.store.activeIndex("notes"))).toBe(3);
    expect(ids(t2.store, "notes")).toEqual(["n0", "n1", "n2"]);
    const used2 = (i: number) =>
      t2.db.usedOwners().includes(sid(t2.store, "notes", i));
    expect([used2(3), used2(4)]).toEqual([true, false]);

    const { store: s } = toyStore();
    const c = { setting: 0, pointer: 0, chat: 0, note: 0 };
    const uns = [
      s.subscribeTable("meta", "setting", () => void (c.setting += 1)),
      s.subscribeTable("meta", "shardPointer", () => void (c.pointer += 1)),
      s.subscribeTable("chats", "chat", () => void (c.chat += 1)),
      s.subscribeTable("notes", "note", () => void (c.note += 1)),
    ];
    run(s.insert("meta", "setting", { id: "s1", value: "v1" }));
    expect(c).toEqual({ setting: 1, pointer: 0, chat: 0, note: 0 });
    run(s.rotate("chats"));
    expect(c).toEqual({ setting: 1, pointer: 1, chat: 1, note: 1 });
    uns.forEach((u) => u());
    run(s.insert("notes", "note", note("a")));
    const first = run(s.rows("notes", "note"));
    expect(run(s.rows("notes", "note"))).toBe(first);
    run(s.insert("notes", "note", note("b")));
    expect(run(s.rows("notes", "note"))).not.toBe(first);

    const leg = appO(5);
    const { db: dbI, store: sI } = toyStore();
    up(dbI, "note", leg, note("a"));
    up(dbI, "note", leg, note("b"));
    del(dbI, "note", leg, "b");
    const ingI = () =>
      run(sI.ingest("notes", "note", run(sI.foreignRows("note", leg.id))));
    expect(ingI()).toEqual({ ingested: 1 });
    expect(ingI()).toEqual({ ingested: 0 });
    tick(1);
    run(sI.remove("notes", "note", "a"));
    expect(ingI()).toEqual({ ingested: 0 });
    expect(ids(sI, "notes")).toEqual([]);

    const { db: db2, store: s2 } = toyStore();
    run(s2.insert("notes", "note", note("present")));
    const batch = [..."abcde"]
      .map((x) => note(x))
      .concat(note("big", "x".repeat(900)));
    batch.forEach((r) => up(db2, "note", leg, r));
    const f2 = run(s2.foreignRows("note", leg.id));
    expect(run(s2.ingest("notes", "note", f2))).toEqual({ ingested: 6 });
    const usage = [0, 1, 2, 3].map((i) =>
      run(db2.ownerUsage(sid(s2, "notes", i))),
    );
    expect(usage.map((u) => u.mutations)).toEqual([3, 3, 1, 0]);
    expect(run(s2.activeIndex("notes"))).toBe(2);
    for (const u of usage) expect(u.bytes).toBeLessThan(1_000);

    const o = appO();
    const t3 = toyStore(o, { holdSync: true });
    setPtr(t3.db, o, "notes", 4);
    up(t3.db, "note", leg, note("a"));
    run(t3.store.reconcileSync());
    const sh3 = [
      o.id,
      sid(t3.store, "chats", 0),
      sid(t3.store, "notes", 3),
      sid(t3.store, "notes", 4),
    ];
    fin(t3.db, sh3);
    const f3 = run(t3.store.foreignRows("note", leg.id));
    const pending = runP(t3.store.ingest("notes", "note", f3));
    await settle();
    expect(ids(t3.store, "notes")).toEqual([]);
    up(t3.db, "note", t3.store.shardOwner("notes", 0), note("a"));
    del(t3.db, "note", t3.store.shardOwner("notes", 0), "a");
    fin(
      t3.db,
      [0, 1, 2].map((i) => sid(t3.store, "notes", i)),
    );
    expect(await pending).toEqual({ ingested: 0 });
    expect(ids(t3.store, "notes")).toEqual([]);
  });
});
