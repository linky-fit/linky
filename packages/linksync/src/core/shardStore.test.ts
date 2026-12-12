import type { Owner } from "@evolu/common";
import { Effect } from "effect";
import {
  run,
  testAppOwner,
  tick,
  toyScopes,
  toyStore,
  type ToySchema,
} from "../testing/helpers";
import { ShardDbError, type Columns } from "./ShardDb";
import { createShardStore, shardPointerId } from "./shardStore";

type TStore = ReturnType<typeof toyStore>["store"];
type TDb = ReturnType<typeof toyStore>["db"];

const note = (id: string, title = `title ${id}`) => ({ id, title });
const settle = () => new Promise((r) => setTimeout(r));
const runP = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(e);
const sid = (s: TStore, sc: "chats" | "notes", i: number) =>
  s.shardOwner(sc, i).id;
const up = (
  db: TDb,
  table: string,
  owner: Owner,
  row: Columns & { isDeleted?: boolean },
) => run(db.mutate([{ kind: "upsert", table, owner, row }]));
const del = (db: TDb, table: string, owner: Owner, id: string) =>
  run(
    db.mutate([{ kind: "update", table, owner, row: { id, isDeleted: true } }]),
  );
const mkStore = (
  db: TDb,
  appOwner = testAppOwner(),
  extra: Partial<
    Parameters<typeof createShardStore<ToySchema, typeof toyScopes>>[0]
  > = {},
) =>
  createShardStore<ToySchema, typeof toyScopes>({
    db,
    appOwner,
    scopes: toyScopes,
    ...extra,
  });
const memRet = () => {
  const saved = new Map<string, number>();
  return {
    saved,
    retention: {
      get: (s: string) => saved.get(s),
      set: (s: string, i: number) => void saved.set(s, i),
    },
  };
};
const setPtr = (
  { db, appOwner }: Pick<ReturnType<typeof toyStore>, "db" | "appOwner">,
  scope: string,
  index: number,
  rotatedAtMs?: number,
) =>
  up(db, "shardPointer", appOwner, {
    id: shardPointerId(scope),
    scope,
    index,
    ...(rotatedAtMs === undefined ? {} : { rotatedAtMs }),
  });
const visIdx = (s: TStore, sc: "chats" | "notes") =>
  run(s.visibleShards(sc)).map((x) => x.index);
const ids = (s: TStore, sc: "notes" | "chats") =>
  (sc === "notes" ? run(s.rows("notes", "note")) : run(s.rows("chats", "chat")))
    .map((r) => r.id)
    .sort();
const pausePtrs = (db: TDb, cond: () => boolean, snapshot = false) => {
  let active = false;
  let rel = () => {};
  const wrapped: TDb = {
    ...db,
    readTable: (t) => {
      if (t === "shardPointer" && active && cond()) {
        active = false;
        const stale = snapshot ? run(db.readTable(t)) : null;
        return Effect.callback(
          (res) =>
            void (rel = () =>
              res(stale ? Effect.succeed(stale) : db.readTable(t))),
        );
      }
      return db.readTable(t);
    },
  };
  return { db: wrapped, arm: () => void (active = true), release: () => rel() };
};

describe("shard store", () => {
  it("writes to active shard, copies forward, tombstones, merges highest-first, isolates foreign, and rotates on bytes", () => {
    const { db, store } = toyStore();
    run(store.insert("notes", "note", { ...note("a"), body: "old" }));
    run(store.rotate("notes"));
    run(store.insert("notes", "note", note("b")));
    const owners = new Map(
      run(db.readTable("note")).map((r) => [r.id, r.ownerId]),
    );
    const [s0, s1] = [0, 1].map((i) => sid(store, "notes", i));
    expect([owners.get("a"), owners.get("b")]).toEqual([s0, s1]);

    run(store.update("notes", "note", "a", { title: "renamed" }));
    const aRows = run(db.readTable("note")).filter((r) => r.id === "a");
    expect(aRows.find((r) => r.ownerId === s0)).toMatchObject({
      title: "title a",
      isDeleted: 1,
    });
    expect(aRows.find((r) => r.ownerId === s1)).toMatchObject({
      title: "renamed",
      body: "old",
      isDeleted: null,
    });
    expect(
      run(store.rows("notes", "note")).find((r) => r.id === "a"),
    ).toMatchObject({ title: "renamed", ownerId: s1 });

    run(store.rotate("notes"));
    run(store.remove("notes", "note", "b"));
    expect(run(db.readTable("note")).filter((r) => r.id === "b")).toMatchObject(
      [{ isDeleted: 1, ownerId: s1 }],
    );
    expect(ids(store, "notes")).toEqual(["a"]);

    const foreign = testAppOwner(9);
    up(db, "note", store.shardOwner("notes", 2), note("m", "new"));
    up(db, "note", store.shardOwner("notes", 0), note("m", "old"));
    up(db, "note", foreign, note("x"));
    expect([
      run(store.rows("notes", "note")).find((r) => r.id === "m")?.title,
      run(store.foreignRows("note", foreign.id)).length,
    ]).toEqual(["new", 1]);
    run(store.insert("notes", "note", note("big", "x".repeat(1_000))));
    expect(run(store.maybeRotate("notes"))).toEqual({
      rotated: false,
      reason: "cooldown",
    });
    tick(1_000);
    expect(run(store.maybeRotate("notes"))).toMatchObject({ rotated: true });
  });

  it("keeps shards until explicit forget, persists across reloads, and handles midway failure", () => {
    const { db, store, appOwner } = toyStore();
    run(store.reconcileSync());
    for (const id of ["s0", "s1", "s2"]) {
      run(store.insert("chats", "chat", { id, text: id }));
      run(store.rotate("chats"));
      run(store.rotate("notes"));
    }
    run(store.reconcileSync());
    expect(db.usedOwners()).toContain(sid(store, "chats", 0));
    expect(run(store.forget("notes"))).toEqual([]);

    const { saved, retention } = memRet();
    const shard1 = sid(store, "chats", 1);
    let fail1 = true;
    const flakyDb: TDb = {
      ...db,
      deleteOwner: (o) =>
        fail1 && o.id === shard1
          ? Effect.fail(
              new ShardDbError({
                table: "owner",
                message: "DatabaseHeldError",
              }),
            )
          : db.deleteOwner(o),
    };
    const mkFlaky = () => mkStore(flakyDb, appOwner, { retention });
    const [tabA, tabB] = [mkFlaky(), mkFlaky()];
    run(tabA.reconcileSync());
    run(tabB.reconcileSync());
    let changed = 0;
    tabA.subscribe("chats", () => void (changed += 1));

    expect(run(Effect.result(tabA.forget("chats")))._tag).toBe("Failure");
    expect([
      saved.get("chats"),
      visIdx(tabA, "chats"),
      visIdx(tabB, "chats"),
      ids(tabA, "chats"),
      ids(tabB, "chats"),
    ]).toEqual([1, [1, 2, 3], [1, 2, 3], ["s1", "s2"], ["s1", "s2"]]);

    fail1 = false;
    expect(run(tabA.forget("chats"))).toEqual([{ scope: "chats", index: 1 }]);
    expect(changed).toBeGreaterThanOrEqual(1);
    expect([
      saved.get("chats"),
      visIdx(tabB, "chats"),
      ids(tabB, "chats"),
      ids(mkStore(db, appOwner, { retention }), "chats"),
      run(tabA.forget("chats")),
    ]).toEqual([2, [2, 3], ["s2"], ["s2"], []]);
    const used = new Set(db.usedOwners());
    expect([0, 1, 2, 3].map((i) => used.has(sid(tabA, "chats", i)))).toEqual([
      false,
      false,
      true,
      true,
    ]);
    const freshDb: TDb = {
      ...db,
      readTable: (t) =>
        t === "shardPointer" ? db.readTable(t) : Effect.succeed([]),
    };
    expect(visIdx(mkStore(freshDb, appOwner), "chats")).toEqual([2, 3]);
  });

  it("holds writes until hydrated, hydrates returning devices newest-first, and guards against stale pointers and sibling forgets", async () => {
    const toy = toyStore(testAppOwner(), {
      holdSync: true,
      holdWritesUntilHydrated: true,
    });
    run(toy.store.reconcileSync());
    const write = runP(
      toy.store.insert("chats", "chat", { id: "c1", text: "hi" }),
    );
    await settle();
    expect(run(toy.db.readTable("chat"))).toEqual([]);
    setPtr(toy, "chats", 3);
    toy.db.finishSync(toy.appOwner.id);
    run(toy.store.syncOwners()).forEach((o) => toy.db.finishSync(o.id));
    await write;
    expect(run(toy.db.readTable("chat")).map((r) => r.ownerId)).toEqual([
      sid(toy.store, "chats", 3),
    ]);

    const owner2 = testAppOwner(2);
    const toy2 = toyStore(owner2, { holdSync: true });
    setPtr(toy2, "notes", 4);
    up(toy2.db, "note", toy2.store.shardOwner("notes", 0), {
      id: "n0",
      body: "old",
    });
    const ret = mkStore(toy2.db, owner2);
    run(ret.reconcileSync());
    expect(
      [0, 1, 2, 3, 4].map((i) =>
        toy2.db.usedOwners().includes(sid(ret, "notes", i)),
      ),
    ).toEqual([false, false, false, true, true]);
    run(ret.hydrationOwners()).forEach((o) => toy2.db.finishSync(o.id));
    await settle();
    expect(await runP(ret.hydrated)).toBe(true);
    for (const i of [0, 1, 2])
      expect(toy2.db.usedOwners()).toContain(sid(ret, "notes", i));

    const owner = testAppOwner();
    const toy3 = toyStore(owner, { holdSync: true });
    setPtr(toy3, "notes", 4);
    const p1 = pausePtrs(toy3.db, () => !toy3.db.isOwnerSynced(owner.id), true);
    const store = mkStore(p1.db, owner);
    run(store.reconcileSync());
    p1.arm();
    const first = runP(store.hydrated);
    await settle();
    setPtr(toy3, "notes", 7);
    [
      sid(store, "chats", 0),
      sid(store, "notes", 3),
      sid(store, "notes", 4),
      owner.id,
    ].forEach((id) => toy3.db.finishSync(id));
    p1.release();
    expect([await first, await runP(store.hydrated)]).toEqual([false, false]);
    [5, 6, 7].forEach((i) => toy3.db.finishSync(sid(store, "notes", i)));
    expect(await runP(store.hydrated)).toBe(true);

    const { retention } = memRet();
    const { db, store: tabA } = toyStore(owner, { retention });
    run(tabA.insert("chats", "chat", { id: "c0", text: "old" }));
    run(tabA.rotate("chats"));
    run(tabA.rotate("chats"));
    const p2 = pausePtrs(db, () => true);
    const tabB = mkStore(p2.db, owner, { retention });
    run(tabB.reconcileSync());
    setPtr({ db, appOwner: owner }, "notes", 0);
    p2.arm();
    const rec = runP(tabB.reconcileSync());
    await settle();
    expect(run(tabA.forget("chats"))).toEqual([{ scope: "chats", index: 0 }]);
    p2.release();
    await rec;
    expect(db.usedOwners()).not.toContain(sid(tabB, "chats", 0));
  });

  it("holds active floor, repairs reset pointers, scopes subscriptions, and ingests legacy rows idempotently", async () => {
    const toy = toyStore();
    setPtr(toy, "notes", 2);
    run(toy.store.insert("notes", "note", note("a")));
    setPtr(toy, "notes", 1);
    expect(ids(toy.store, "notes")).toEqual(["a"]);
    run(toy.store.insert("notes", "note", note("b")));
    expect([
      run(toy.db.readTable("note")).find((r) => r.id === "b")?.ownerId,
      await runP(toy.store.repairPointers()),
    ]).toEqual([
      sid(toy.store, "notes", 2),
      [{ scope: "notes", from: 1, to: 2 }],
    ]);

    const toy2 = toyStore();
    [0, 1, 2, 3].forEach((i) =>
      up(toy2.db, "note", toy2.store.shardOwner("notes", i), note(`n${i}`)),
    );
    del(toy2.db, "note", toy2.store.shardOwner("notes", 3), "n3");
    setPtr(toy2, "notes", 3, 1);
    setPtr(toy2, "notes", 0);
    run(toy2.store.reconcileSync());
    expect([
      await runP(toy2.store.repairPointers()),
      run(toy2.store.activeIndex("notes")),
      ids(toy2.store, "notes"),
      toy2.db.usedOwners().includes(sid(toy2.store, "notes", 3)),
      toy2.db.usedOwners().includes(sid(toy2.store, "notes", 4)),
    ]).toEqual([
      [{ scope: "notes", from: 0, to: 3 }],
      3,
      ["n0", "n1", "n2"],
      true,
      false,
    ]);

    const { store } = toyStore();
    const c = { setting: 0, pointer: 0, chat: 0, note: 0 };
    const uns = [
      store.subscribeTable("meta", "setting", () => void (c.setting += 1)),
      store.subscribeTable("meta", "shardPointer", () => void (c.pointer += 1)),
      store.subscribeTable("chats", "chat", () => void (c.chat += 1)),
      store.subscribeTable("notes", "note", () => void (c.note += 1)),
    ];
    run(store.insert("meta", "setting", { id: "s1", value: "v1" }));
    expect(c).toEqual({ setting: 1, pointer: 0, chat: 0, note: 0 });
    run(store.rotate("chats"));
    expect(c).toEqual({ setting: 1, pointer: 1, chat: 1, note: 1 });
    uns.forEach((u) => u());
    run(store.insert("notes", "note", note("a")));
    const first = run(store.rows("notes", "note"));
    expect(run(store.rows("notes", "note"))).toBe(first);
    run(store.insert("notes", "note", note("b")));
    expect(run(store.rows("notes", "note"))).not.toBe(first);

    const legacy = testAppOwner(5);
    const { db: dbI, store: sI } = toyStore();
    up(dbI, "note", legacy, note("a"));
    up(dbI, "note", legacy, note("b"));
    del(dbI, "note", legacy, "b");
    const foreign = () => run(sI.foreignRows("note", legacy.id));
    expect([
      run(sI.ingest("notes", "note", foreign())),
      run(sI.ingest("notes", "note", foreign())),
    ]).toEqual([{ ingested: 1 }, { ingested: 0 }]);
    tick(1);
    run(sI.remove("notes", "note", "a"));
    expect([
      run(sI.ingest("notes", "note", foreign())),
      ids(sI, "notes"),
    ]).toEqual([{ ingested: 0 }, []]);

    const { db: db2, store: s2 } = toyStore();
    run(s2.insert("notes", "note", note("present")));
    [
      ...["a", "b", "c", "d", "e"].map((id) => note(id)),
      note("big", "x".repeat(900)),
    ].forEach((r) => up(db2, "note", legacy, r));
    expect(
      run(s2.ingest("notes", "note", run(s2.foreignRows("note", legacy.id)))),
    ).toEqual({ ingested: 6 });
    const usage = [0, 1, 2, 3].map((i) =>
      run(db2.ownerUsage(sid(s2, "notes", i))),
    );
    expect([
      usage.map((u) => u.mutations),
      run(s2.activeIndex("notes")),
    ]).toEqual([[3, 3, 1, 0], 2]);
    for (const u of usage) expect(u.bytes).toBeLessThan(1_000);

    const owner = testAppOwner();
    const toy3 = toyStore(owner, { holdSync: true });
    setPtr(toy3, "notes", 4);
    up(toy3.db, "note", legacy, note("a"));
    run(toy3.store.reconcileSync());
    [
      owner.id,
      sid(toy3.store, "chats", 0),
      sid(toy3.store, "notes", 3),
      sid(toy3.store, "notes", 4),
    ].forEach((id) => toy3.db.finishSync(id));
    const pending = runP(
      toy3.store.ingest(
        "notes",
        "note",
        run(toy3.store.foreignRows("note", legacy.id)),
      ),
    );
    await settle();
    expect(ids(toy3.store, "notes")).toEqual([]);
    up(toy3.db, "note", toy3.store.shardOwner("notes", 0), note("a"));
    del(toy3.db, "note", toy3.store.shardOwner("notes", 0), "a");
    [0, 1, 2].forEach((i) => toy3.db.finishSync(sid(toy3.store, "notes", i)));
    expect([await pending, ids(toy3.store, "notes")]).toEqual([
      { ingested: 0 },
      [],
    ]);
  });
});
