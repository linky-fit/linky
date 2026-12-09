import { Effect } from "effect";
import {
  run,
  testAppOwner,
  tick,
  toyScopes,
  toyStore,
  type ToySchema,
} from "../testing/toy";
import { ShardDbError } from "./ShardDb";
import {
  createShardStore,
  shardPointerId,
  type StoreTrace,
} from "./shardStore";

const note = (id: string, title = `title ${id}`) => ({ id, title });

describe("shard store", () => {
  describe("writes", () => {
    it("sends inserts to the new shard after a rotation and never to the old one", () => {
      const { db, store } = toyStore();
      run(store.insert("notes", "note", note("a")));
      run(store.rotate("notes"));
      run(store.insert("notes", "note", note("b")));
      const byOwner = new Map(
        run(db.readTable("note")).map((row) => [row.id, row.ownerId]),
      );
      expect(byOwner.get("a")).toBe(store.shardOwner("notes", 0).id);
      expect(byOwner.get("b")).toBe(store.shardOwner("notes", 1).id);
    });

    it("copies a row of an old shard into the active shard and tombstones the old copy", () => {
      const { db, store } = toyStore();
      run(store.insert("notes", "note", { ...note("a"), body: "old" }));
      run(store.rotate("notes"));
      run(store.update("notes", "note", "a", { title: "renamed" }));

      const shard0 = store.shardOwner("notes", 0).id;
      const shard1 = store.shardOwner("notes", 1).id;
      const rows = run(db.readTable("note"));
      const old = rows.find((row) => row.ownerId === shard0);
      const copy = rows.find((row) => row.ownerId === shard1);
      expect(old).toMatchObject({ id: "a", title: "title a", isDeleted: 1 });
      expect(copy).toMatchObject({
        id: "a",
        title: "renamed",
        body: "old",
        isDeleted: null,
      });

      const visible = run(store.rows("notes", "note"));
      expect(visible).toHaveLength(1);
      expect(visible[0]).toMatchObject({ title: "renamed", ownerId: shard1 });
    });

    it("writes nothing for an update that changes no value, and the whole patch for one that changes any", () => {
      const { db, store } = toyStore();
      run(store.insert("notes", "note", { ...note("a"), body: "old" }));
      const owner = store.shardOwner("notes", 0).id;
      const mutate = vi.spyOn(db, "mutate");

      run(
        store.update("notes", "note", "a", { title: "title a", body: "old" }),
      );
      run(
        store.write("notes", "note", [
          { kind: "update", id: "a", patch: { title: "title a" } },
        ]),
      );
      expect(mutate).not.toHaveBeenCalled();
      expect(run(db.ownerUsage(owner)).mutations).toBe(1);

      run(
        store.update("notes", "note", "a", { title: "title a", body: "new" }),
      );
      expect(mutate).toHaveBeenCalledOnce();
      expect(mutate.mock.calls[0]?.[0]).toEqual([
        expect.objectContaining({
          kind: "update",
          row: { id: "a", title: "title a", body: "new" },
        }),
      ]);
    });

    it("leaves a row in its old shard when an update changes nothing, and copies it once one does", () => {
      const { db, store } = toyStore();
      run(store.insert("notes", "note", { ...note("a"), body: "old" }));
      run(store.rotate("notes"));
      run(store.update("notes", "note", "a", { body: "old" }));
      expect(run(db.readTable("note"))).toHaveLength(1);

      run(
        store.write("notes", "note", [
          { kind: "update", id: "a", patch: { body: "old" } },
          { kind: "update", id: "a", patch: { body: "new" } },
        ]),
      );
      const shard0 = store.shardOwner("notes", 0).id;
      const shard1 = store.shardOwner("notes", 1).id;
      const rows = run(db.readTable("note"));
      expect(rows.find((row) => row.ownerId === shard0)).toMatchObject({
        isDeleted: 1,
      });
      expect(rows.find((row) => row.ownerId === shard1)).toMatchObject({
        title: "title a",
        body: "new",
        isDeleted: null,
      });
    });

    it("tombstones a removed row where it lives", () => {
      const { db, store } = toyStore();
      run(store.insert("notes", "note", note("a")));
      run(store.rotate("notes"));
      run(store.remove("notes", "note", "a"));
      const rows = run(db.readTable("note"));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        isDeleted: 1,
        ownerId: store.shardOwner("notes", 0).id,
      });
      expect(run(store.rows("notes", "note"))).toEqual([]);
    });
  });

  describe("merged reads", () => {
    it("returns the copy from the highest shard when an id exists in several", () => {
      const { db, store } = toyStore();
      const shard0 = store.shardOwner("notes", 0);
      const shard2 = store.shardOwner("notes", 2);
      run(store.rotate("notes"));
      run(store.rotate("notes"));
      run(
        db.mutate([
          {
            kind: "upsert",
            table: "note",
            owner: shard2,
            row: note("a", "new"),
          },
          {
            kind: "upsert",
            table: "note",
            owner: shard0,
            row: note("a", "old"),
          },
        ]),
      );
      const rows = run(store.rows("notes", "note"));
      expect(rows).toHaveLength(1);
      expect(rows[0]?.title).toBe("new");
    });

    it("ignores rows of owners outside the visible shards", () => {
      const { db, store } = toyStore();
      const foreign = testAppOwner(9);
      run(
        db.mutate([
          {
            kind: "upsert",
            table: "note",
            owner: foreign,
            row: note("x"),
          },
        ]),
      );
      expect(run(store.rows("notes", "note"))).toEqual([]);
      expect(run(store.foreignRows("note", foreign.id))).toHaveLength(1);
    });
  });

  describe("rotation", () => {
    it("rotates once the byte threshold is reached", () => {
      const { store } = toyStore();
      run(store.insert("notes", "note", note("a", "x".repeat(1_000))));
      expect(run(store.maybeRotate("notes"))).toMatchObject({ rotated: true });
    });

    it("keeps a locally written index until the read model shows it", () => {
      const { db, appOwner } = toyStore();
      let pointerVisible = true;
      const lagging: typeof db = {
        ...db,
        readTable: (table) =>
          table === "shardPointer" && !pointerVisible
            ? Effect.succeed([])
            : db.readTable(table),
      };
      const store = createShardStore<ToySchema, typeof toyScopes>({
        db: lagging,
        appOwner,
        scopes: toyScopes,
      });
      pointerVisible = false;
      run(store.rotate("notes"));
      expect(run(store.activeIndex("notes"))).toBe(1);
      run(store.insert("notes", "note", note("a")));
      expect(run(db.readTable("note"))[0]?.ownerId).toBe(
        store.shardOwner("notes", 1).id,
      );
      pointerVisible = true;
      expect(run(store.activeIndex("notes"))).toBe(1);
    });
  });

  describe("subscribe set", () => {
    it("keeps existing shards until an explicit forget", () => {
      const { db, store } = toyStore();
      run(store.reconcileSync());
      expect(db.usedOwners()).toContain(store.shardOwner("chats", 0).id);
      for (let i = 0; i < 3; i += 1) run(store.rotate("chats"));
      run(store.reconcileSync());
      expect(db.usedOwners()).toContain(store.shardOwner("chats", 0).id);
      run(store.forget("chats"));
      const used = new Set(db.usedOwners());
      expect(used.has(store.shardOwner("chats", 0).id)).toBe(false);
      expect(used.has(store.shardOwner("chats", 1).id)).toBe(false);
      expect(used.has(store.shardOwner("chats", 2).id)).toBe(true);
      expect(used.has(store.shardOwner("chats", 3).id)).toBe(true);
      expect(run(store.visibleShards("chats")).map((s) => s.index)).toEqual([
        2, 3,
      ]);
    });

    it("forgets nothing for never-forget scopes", () => {
      const { store } = toyStore();
      for (let i = 0; i < 3; i += 1) run(store.rotate("notes"));
      expect(run(store.forget())).toEqual([]);
    });
  });

  it("a fresh store follows only the newest window and persists explicit forgetting across reloads", () => {
    const { db, store, appOwner } = toyStore();
    run(store.insert("chats", "chat", { id: "old", text: "hi" }));
    for (let i = 0; i < 3; i += 1) run(store.rotate("chats"));
    const saved = new Map<string, number>();
    const retention = {
      get: (scope: string) => saved.get(scope),
      set: (scope: string, first: number) => {
        saved.set(scope, first);
      },
    };
    const reopen = () =>
      createShardStore<ToySchema, typeof toyScopes>({
        db,
        appOwner,
        scopes: toyScopes,
        retention,
      });
    const existing = reopen();
    expect(run(existing.rows("chats", "chat"))).toHaveLength(1);
    let changed = 0;
    existing.subscribe("chats", () => {
      changed += 1;
    });
    expect(run(existing.forget("chats"))).toEqual([
      { scope: "chats", index: 0 },
      { scope: "chats", index: 1 },
    ]);
    expect(changed).toBeGreaterThanOrEqual(1);
    expect(run(db.readTable("chat"))).toEqual([]);
    expect(run(reopen().rows("chats", "chat"))).toEqual([]);
    // A second forget on the same active window deletes nothing again.
    expect(run(existing.forget("chats"))).toEqual([]);
    const freshDb = {
      ...db,
      readTable: <T extends keyof ToySchema & string>(table: T) =>
        table === "shardPointer" ? db.readTable(table) : Effect.succeed([]),
    };
    const fresh = createShardStore<ToySchema, typeof toyScopes>({
      db: freshDb,
      appOwner,
      scopes: toyScopes,
    });
    expect(
      run(fresh.visibleShards("chats")).map((shard) => shard.index),
    ).toEqual([2, 3]);
  });

  it("keeps sibling tabs on the confirmed retention boundary when a multi-shard forget fails midway", () => {
    const { db, store: seedStore, appOwner } = toyStore();
    run(seedStore.insert("chats", "chat", { id: "s0", text: "zero" }));
    run(seedStore.rotate("chats"));
    run(seedStore.insert("chats", "chat", { id: "s1", text: "one" }));
    run(seedStore.rotate("chats"));
    run(seedStore.insert("chats", "chat", { id: "s2", text: "two" }));
    run(seedStore.rotate("chats"));

    const saved = new Map<string, number>();
    const retention = {
      get: (scope: string) => saved.get(scope),
      set: (scope: string, first: number) => {
        saved.set(scope, first);
      },
    };
    const shard1Id = seedStore.shardOwner("chats", 1).id;
    let failShard1 = true;
    const flakyDb = {
      ...db,
      deleteOwner: (owner: Parameters<typeof db.deleteOwner>[0]) =>
        failShard1 && owner.id === shard1Id
          ? Effect.fail(
              new ShardDbError({
                table: "owner",
                message: "DatabaseHeldError",
              }),
            )
          : db.deleteOwner(owner),
    };
    const tabA = createShardStore<ToySchema, typeof toyScopes>({
      db: flakyDb,
      appOwner,
      scopes: toyScopes,
      retention,
    });
    const tabB = createShardStore<ToySchema, typeof toyScopes>({
      db: flakyDb,
      appOwner,
      scopes: toyScopes,
      retention,
    });
    run(tabA.reconcileSync());
    run(tabB.reconcileSync());

    const result = run(Effect.result(tabA.forget("chats")));
    expect(result._tag).toBe("Failure");
    expect(saved.get("chats")).toBe(1);
    expect(run(tabA.visibleShards("chats")).map((s) => s.index)).toEqual([
      1, 2, 3,
    ]);
    expect(run(tabB.visibleShards("chats")).map((s) => s.index)).toEqual([
      1, 2, 3,
    ]);
    expect(
      run(tabA.rows("chats", "chat"))
        .map((r) => r.id)
        .sort(),
    ).toEqual(["s1", "s2"]);
    expect(
      run(tabB.rows("chats", "chat"))
        .map((r) => r.id)
        .sort(),
    ).toEqual(["s1", "s2"]);

    failShard1 = false;
    expect(run(tabA.forget("chats"))).toEqual([{ scope: "chats", index: 1 }]);
    expect(saved.get("chats")).toBe(2);
    expect(run(tabB.visibleShards("chats")).map((s) => s.index)).toEqual([
      2, 3,
    ]);
    expect(run(tabB.rows("chats", "chat")).map((r) => r.id)).toEqual(["s2"]);
  });

  it("retains a subscribed shard zero when another device jumps several pointers ahead", () => {
    const { db, appOwner } = toyStore();
    const setPointer = (index: number) =>
      run(
        db.mutate([
          {
            kind: "upsert",
            table: "shardPointer",
            owner: appOwner,
            row: { id: shardPointerId("chats"), scope: "chats", index },
          },
        ]),
      );
    setPointer(0);
    const store = createShardStore<ToySchema, typeof toyScopes>({
      db,
      appOwner,
      scopes: toyScopes,
    });
    run(store.reconcileSync());
    run(store.hydrated);
    setPointer(3);
    expect(
      run(store.visibleShards("chats")).map((shard) => shard.index),
    ).toEqual([0, 1, 2, 3]);
    run(store.forget("chats"));
    expect(
      run(store.visibleShards("chats")).map((shard) => shard.index),
    ).toEqual([2, 3]);
  });

  describe("hydration", () => {
    const setPointer = (
      { db, appOwner }: ReturnType<typeof toyStore>,
      index: number,
    ) =>
      run(
        db.mutate([
          {
            kind: "upsert",
            table: "shardPointer",
            owner: appOwner,
            row: { id: shardPointerId("chats"), scope: "chats", index },
          },
        ]),
      );
    const hydrated = (store: ReturnType<typeof toyStore>["store"]) =>
      Effect.runPromise(store.hydrated);
    const settle = () => new Promise((resolve) => setTimeout(resolve));

    it("holds a write until the pointers are known, when asked to", async () => {
      const toy = toyStore(testAppOwner(), {
        holdSync: true,
        holdWritesUntilHydrated: true,
      });
      const { db, store, appOwner } = toy;
      run(store.reconcileSync());
      const write = Effect.runPromise(
        store.insert("chats", "chat", { id: "c1", text: "hi" }),
      );
      await settle();
      expect(run(db.readTable("chat"))).toEqual([]);

      setPointer(toy, 3);
      db.finishSync(appOwner.id);
      for (const owner of run(store.syncOwners())) db.finishSync(owner.id);
      await write;
      expect(run(db.readTable("chat")).map((row) => row.ownerId)).toEqual([
        store.shardOwner("chats", 3).id,
      ]);
    });

    it("hydrates a returning device on the app owner and newest shards, then subscribes older shards in the background", async () => {
      const appOwner = testAppOwner();
      const { db, store: seedStore } = toyStore(appOwner, { holdSync: true });
      // Seed 5 rotated shards locally (0..4) in a forget: "never" scope ("notes").
      run(
        db.mutate([
          {
            kind: "upsert",
            table: "shardPointer",
            owner: appOwner,
            row: { id: shardPointerId("notes"), scope: "notes", index: 4 },
          },
          {
            kind: "upsert",
            table: "note",
            owner: seedStore.shardOwner("notes", 0),
            row: { id: "n0", body: "old" },
          },
        ]),
      );

      // Reopen as a returning persistent device (holdWritesUntilHydrated is false).
      const store = createShardStore<ToySchema, typeof toyScopes>({
        db,
        appOwner,
        scopes: toyScopes,
      });
      run(store.reconcileSync());

      // Before hydration, only appOwner + newest 2 shards [3, 4] of notes (+ chats 0) are subscribed.
      const before = db.usedOwners();
      expect(before).toContain(appOwner.id);
      expect(before).toContain(store.shardOwner("notes", 3).id);
      expect(before).toContain(store.shardOwner("notes", 4).id);
      expect(before).not.toContain(store.shardOwner("notes", 0).id);
      expect(before).not.toContain(store.shardOwner("notes", 1).id);
      expect(before).not.toContain(store.shardOwner("notes", 2).id);

      // Finishing only those priority owners hydrates the returning device.
      for (const owner of run(store.hydrationOwners())) db.finishSync(owner.id);
      await settle();
      expect(await hydrated(store)).toBe(true);

      // Older retired shards subscribe in the background after hydration.
      const after = db.usedOwners();
      expect(after).toContain(store.shardOwner("notes", 0).id);
      expect(after).toContain(store.shardOwner("notes", 1).id);
      expect(after).toContain(store.shardOwner("notes", 2).id);
    });

    it("does not hydrate from a pointer snapshot read before the app owner finished syncing", async () => {
      const appOwner = testAppOwner();
      const { db } = toyStore(appOwner, { holdSync: true });
      run(
        db.mutate([
          {
            kind: "upsert",
            table: "shardPointer",
            owner: appOwner,
            row: { id: shardPointerId("notes"), scope: "notes", index: 4 },
          },
        ]),
      );

      let pausePointerRead = false;
      let releasePointerRead = () => {};
      const pausedDb: typeof db = {
        ...db,
        readTable: (table) => {
          if (
            table === "shardPointer" &&
            pausePointerRead &&
            !db.isOwnerSynced(appOwner.id)
          ) {
            pausePointerRead = false;
            const stale = run(db.readTable(table));
            return Effect.callback((resume) => {
              releasePointerRead = () => resume(Effect.succeed(stale));
            });
          }
          return db.readTable(table);
        },
      };
      const store = createShardStore<ToySchema, typeof toyScopes>({
        db: pausedDb,
        appOwner,
        scopes: toyScopes,
      });
      run(store.reconcileSync());

      pausePointerRead = true;
      const firstCheck = Effect.runPromise(store.hydrated);
      await new Promise((resolve) => setTimeout(resolve));

      // Pointer advances to 7 as the app owner finishes syncing while shards 3..4 sync.
      run(
        db.mutate([
          {
            kind: "upsert",
            table: "shardPointer",
            owner: appOwner,
            row: { id: shardPointerId("notes"), scope: "notes", index: 7 },
          },
        ]),
      );
      db.finishSync(store.shardOwner("chats", 0).id);
      db.finishSync(store.shardOwner("notes", 3).id);
      db.finishSync(store.shardOwner("notes", 4).id);
      db.finishSync(appOwner.id);
      releasePointerRead();

      expect(await firstCheck).toBe(false);
      expect(await hydrated(store)).toBe(false);

      for (const index of [5, 6, 7])
        db.finishSync(store.shardOwner("notes", index).id);
      expect(await hydrated(store)).toBe(true);
    });
  });

  describe("pointers", () => {
    /**
     * The toy store over a port that counts pointer loads and subscriptions,
     * can pause the next pointer load, and can hold pointer change notices.
     */
    const pointerHarness = (toy: ReturnType<typeof toyStore>) => {
      const { db, appOwner } = toy;
      const counts = { loads: 0, subscriptions: 0 };
      let pauseNext = false;
      let release = () => {};
      let noticesHeld = false;
      const port: typeof db = {
        ...db,
        readTable: (table) => {
          if (table !== "shardPointer") return db.readTable(table);
          counts.loads += 1;
          if (!pauseNext) return db.readTable(table);
          pauseNext = false;
          const seen = run(db.readTable(table));
          return Effect.callback((resume) => {
            release = () => resume(Effect.succeed(seen));
          });
        },
        subscribe: (table, listener) => {
          if (table !== "shardPointer") return db.subscribe(table, listener);
          counts.subscriptions += 1;
          return db.subscribe(table, () => {
            if (!noticesHeld) listener();
          });
        },
      };
      const store = createShardStore<ToySchema, typeof toyScopes>({
        db: port,
        appOwner,
        scopes: toyScopes,
      });
      const setPointer = (scope: string, index: number) =>
        run(
          db.mutate([
            {
              kind: "upsert",
              table: "shardPointer",
              owner: appOwner,
              row: { id: shardPointerId(scope), scope, index },
            },
          ]),
        );
      const ownerOfNote = (id: string) =>
        run(db.readTable("note")).find((row) => row.id === id)?.ownerId;
      return {
        store,
        counts,
        setPointer,
        ownerOfNote,
        pauseNextLoad: () => {
          pauseNext = true;
          return () => release();
        },
        holdNotices: () => {
          noticesHeld = true;
        },
      };
    };

    it("loads the pointers once behind one subscription however many readers and writers ask", () => {
      const { store, counts } = pointerHarness(toyStore());
      const stops = [
        store.subscribe("notes", () => {}),
        store.subscribe("chats", () => {}),
        store.subscribePointers(() => {}),
        store.followPointers(() => {}),
      ];
      run(store.reconcileSync());
      for (let i = 0; i < 3; i += 1) {
        run(store.insert("notes", "note", note(`n${i}`)));
        run(store.rows("notes", "note"));
        run(store.maybeRotate("chats"));
        run(store.activeIndex("chats"));
      }
      for (const stop of stops) stop();

      expect(counts).toEqual({ loads: 1, subscriptions: 1 });
    });

    it("writes into the shard a pointer change from another device names", () => {
      const { store, setPointer, ownerOfNote } = pointerHarness(toyStore());
      run(store.insert("notes", "note", note("a")));
      let heard = 0;
      store.subscribePointers(() => {
        heard += 1;
      });

      setPointer("notes", 3);
      run(store.insert("notes", "note", note("b")));

      expect(heard).toBe(1);
      expect(ownerOfNote("b")).toBe(store.shardOwner("notes", 3).id);
    });

    it("keeps reading and writing the shard it saw active after a pointer drop, until repair raises the pointer again", async () => {
      const toy = toyStore();
      const { store, setPointer, ownerOfNote } = pointerHarness(toy);
      setPointer("notes", 2);
      run(store.insert("notes", "note", note("a")));
      setPointer("notes", 1);

      expect(run(store.rows("notes", "note")).map((row) => row.id)).toEqual([
        "a",
      ]);
      run(store.insert("notes", "note", note("b")));
      expect(ownerOfNote("b")).toBe(store.shardOwner("notes", 2).id);
      expect(await Effect.runPromise(store.repairPointers())).toEqual([
        { scope: "notes", from: 1, to: 2 },
      ]);
      expect(
        run(toy.db.readTable("shardPointer")).find(
          (row) => row.scope === "notes",
        )?.index,
      ).toBe(2);
    });

    it("writes into the shard of the current pointer when a change overtook the write's own pointer load", async () => {
      const { store, setPointer, ownerOfNote, pauseNextLoad } =
        pointerHarness(toyStore());
      setPointer("notes", 1);
      const release = pauseNextLoad();
      const insert = Effect.runPromise(
        store.insert("notes", "note", note("late")),
      );
      setPointer("notes", 2);
      release();
      await insert;

      expect(ownerOfNote("late")).toBe(store.shardOwner("notes", 2).id);
    });

    it("reads the pointers the app owner's first round brought before its change notice arrives", () => {
      const toy = toyStore(testAppOwner(), { holdSync: true });
      const { store, setPointer, holdNotices } = pointerHarness(toy);
      expect(run(store.activeIndex("notes"))).toBe(0);

      holdNotices();
      setPointer("notes", 2);
      toy.db.finishSync(toy.appOwner.id);

      expect(run(store.activeIndex("notes"))).toBe(2);
    });
  });

  describe("pointer repair", () => {
    const settle = () => new Promise((resolve) => setTimeout(resolve));
    const seedNotes = (
      { db, store }: ReturnType<typeof toyStore>,
      indexes: ReadonlyArray<number>,
    ) =>
      run(
        db.mutate(
          indexes.map((index) => ({
            kind: "upsert",
            table: "note",
            owner: store.shardOwner("notes", index),
            row: note(`n${index}`),
          })),
        ),
      );
    const answerUsedOwners = async (db: ReturnType<typeof toyStore>["db"]) => {
      for (const ownerId of db.usedOwners()) db.finishSync(ownerId);
      await settle();
    };
    const pointerOf = ({ db }: ReturnType<typeof toyStore>) =>
      run(db.readTable("shardPointer")).find((row) => row.scope === "notes");

    it("moves a reset pointer up to the newest shard holding rows", async () => {
      const toy = toyStore();
      const { db, store } = toy;
      seedNotes(toy, [0, 1, 2, 3]);
      const pointerId = shardPointerId("notes");
      run(
        db.mutate([
          {
            kind: "update",
            table: "note",
            owner: store.shardOwner("notes", 3),
            row: { id: "n3", isDeleted: true },
          },
          {
            kind: "upsert",
            table: "shardPointer",
            owner: toy.appOwner,
            row: { id: pointerId, scope: "notes", index: 3, rotatedAtMs: 1 },
          },
          {
            kind: "update",
            table: "shardPointer",
            owner: toy.appOwner,
            row: { id: pointerId, index: 0 },
          },
        ]),
      );
      run(store.reconcileSync());

      expect(await Effect.runPromise(store.repairPointers())).toEqual([
        { scope: "notes", from: 0, to: 3 },
      ]);
      expect(run(store.activeIndex("notes"))).toBe(3);
      expect(pointerOf(toy)?.rotatedAtMs).toBeGreaterThan(1);
      expect(
        run(store.rows("notes", "note"))
          .map((row) => row.id)
          .sort(),
      ).toEqual(["n0", "n1", "n2"]);
      expect(db.usedOwners()).toContain(store.shardOwner("notes", 3).id);
      expect(db.usedOwners()).not.toContain(store.shardOwner("notes", 4).id);
    });

    it("never moves the pointer below a rotation made meanwhile", async () => {
      const toy = toyStore(testAppOwner(), { holdSync: true });
      const { db, store } = toy;
      seedNotes(toy, [1, 2]);
      run(store.reconcileSync());
      for (const owner of run(store.syncOwners())) db.finishSync(owner.id);
      const repairs = Effect.runPromise(store.repairPointers());
      await settle();
      for (let i = 0; i < 3; i += 1) run(store.rotate("notes"));
      for (let i = 0; i < 3; i += 1) await answerUsedOwners(db);

      expect(await repairs).toEqual([]);
      expect(run(store.activeIndex("notes"))).toBe(3);
      expect(pointerOf(toy)?.index).toBe(3);
    });
  });

  describe("legacy ingest", () => {
    const legacy = testAppOwner(5);
    const seedLegacy = (db: ReturnType<typeof toyStore>["db"]) =>
      run(
        db.mutate([
          { kind: "upsert", table: "note", owner: legacy, row: note("a") },
          { kind: "upsert", table: "note", owner: legacy, row: note("b") },
          {
            kind: "update",
            table: "note",
            owner: legacy,
            row: { id: "b", isDeleted: true },
          },
        ]),
      );

    it("copies live foreign rows into the active shard once", () => {
      const { db, store } = toyStore();
      seedLegacy(db);
      const legacyRows = () => run(store.foreignRows("note", legacy.id));
      expect(run(store.ingest("notes", "note", legacyRows()))).toEqual({
        ingested: 1,
      });
      expect(run(store.rows("notes", "note")).map((row) => row.id)).toEqual([
        "a",
      ]);
      expect(run(store.ingest("notes", "note", legacyRows()))).toEqual({
        ingested: 0,
      });
    });

    it("re-ingests a row the legacy owner updated later", () => {
      const { db, store } = toyStore();
      seedLegacy(db);
      run(
        store.ingest(
          "notes",
          "note",
          run(store.foreignRows("note", legacy.id)),
        ),
      );
      tick(1);
      run(
        db.mutate([
          {
            kind: "update",
            table: "note",
            owner: legacy,
            row: { id: "a", title: "later" },
          },
        ]),
      );
      expect(
        run(
          store.ingest(
            "notes",
            "note",
            run(store.foreignRows("note", legacy.id)),
          ),
        ),
      ).toEqual({ ingested: 1 });
      expect(run(store.rows("notes", "note"))[0]?.title).toBe("later");
    });

    it("waits for hydration and compares with the copies that synced meanwhile", async () => {
      const { db, store } = toyStore(testAppOwner(), { holdSync: true });
      seedLegacy(db);
      const ingested = Effect.runPromise(
        store.ingest(
          "notes",
          "note",
          run(store.foreignRows("note", legacy.id)),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve));
      expect(run(store.rows("notes", "note"))).toEqual([]);

      await Effect.runPromise(
        db.mutate([
          {
            kind: "upsert",
            table: "note",
            owner: store.shardOwner("notes", 0),
            row: note("a", "edited on another device"),
          },
        ]),
      );
      for (const owner of run(store.syncOwners())) db.finishSync(owner.id);
      expect(await ingested).toEqual({ ingested: 0 });
      expect(run(store.rows("notes", "note"))[0]?.title).toBe(
        "edited on another device",
      );
    });

    it("spreads a history larger than a shard over rotated shards", () => {
      const { db, store } = toyStore();
      run(store.insert("notes", "note", note("present")));
      const rows = ["a", "b", "c", "d", "e"].map((id) => note(id));
      const big = note("big", "x".repeat(900));
      run(
        db.mutate(
          [...rows, big].map((row) => ({
            kind: "upsert" as const,
            table: "note",
            owner: legacy,
            row,
          })),
        ),
      );
      expect(
        run(
          store.ingest(
            "notes",
            "note",
            run(store.foreignRows("note", legacy.id)),
          ),
        ),
      ).toEqual({ ingested: 6 });

      const shardUsage = [0, 1, 2, 3].map((index) =>
        run(db.ownerUsage(store.shardOwner("notes", index).id)),
      );
      expect(shardUsage.map((usage) => usage.mutations)).toEqual([3, 3, 1, 0]);
      for (const usage of shardUsage) expect(usage.bytes).toBeLessThan(1_000);
      expect(run(store.activeIndex("notes"))).toBe(2);
      expect(run(store.rows("notes", "note"))).toHaveLength(7);
    });

    it("budgets text in UTF-8 bytes, so four-byte characters fill a shard four times sooner", () => {
      const { db, store } = toyStore();
      // 200 characters, 800 bytes: one fits under the 1000-byte rule, two do not.
      const rows = ["a", "b", "c"].map((id) => note(id, "😀".repeat(200)));
      run(
        db.mutate(
          rows.map((row) => ({
            kind: "upsert" as const,
            table: "note",
            owner: legacy,
            row,
          })),
        ),
      );
      run(
        store.ingest(
          "notes",
          "note",
          run(store.foreignRows("note", legacy.id)),
        ),
      );

      expect(
        [0, 1, 2].map((index) =>
          run(db.ownerUsage(store.shardOwner("notes", index).id)),
        ),
      ).toEqual([
        { mutations: 1, bytes: 800 },
        { mutations: 1, bytes: 800 },
        { mutations: 1, bytes: 800 },
      ]);
      expect(run(store.activeIndex("notes"))).toBe(2);
    });

    it("does not resurrect a row the shards have deleted", () => {
      const { db, store } = toyStore();
      seedLegacy(db);
      run(
        store.ingest(
          "notes",
          "note",
          run(store.foreignRows("note", legacy.id)),
        ),
      );
      tick(1);
      run(store.remove("notes", "note", "a"));
      expect(
        run(
          store.ingest(
            "notes",
            "note",
            run(store.foreignRows("note", legacy.id)),
          ),
        ),
      ).toEqual({ ingested: 0 });
      expect(run(store.rows("notes", "note"))).toEqual([]);
    });

    it("waits for retired shards to sync before deduplicating legacy rows against tombstones", async () => {
      const appOwner = testAppOwner();
      const { db, store } = toyStore(appOwner, { holdSync: true });
      run(
        db.mutate([
          {
            kind: "upsert",
            table: "shardPointer",
            owner: appOwner,
            row: { id: shardPointerId("notes"), scope: "notes", index: 4 },
          },
          { kind: "upsert", table: "note", owner: legacy, row: note("a") },
        ]),
      );
      run(store.reconcileSync());

      // Hydrate on priority owners while retired shards 0..2 are still syncing in the background.
      db.finishSync(appOwner.id);
      db.finishSync(store.shardOwner("chats", 0).id);
      db.finishSync(store.shardOwner("notes", 3).id);
      db.finishSync(store.shardOwner("notes", 4).id);
      expect(await Effect.runPromise(store.hydrated)).toBe(true);

      const pendingIngest = Effect.runPromise(
        store.ingest(
          "notes",
          "note",
          run(store.foreignRows("note", legacy.id)),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve));
      expect(run(store.rows("notes", "note"))).toEqual([]);

      // Retired shard 0 delivers a tombstone for row "a" before finishing background sync.
      run(
        db.mutate([
          {
            kind: "upsert",
            table: "note",
            owner: store.shardOwner("notes", 0),
            row: note("a"),
          },
          {
            kind: "update",
            table: "note",
            owner: store.shardOwner("notes", 0),
            row: { id: "a", isDeleted: true },
          },
        ]),
      );
      for (const index of [0, 1, 2])
        db.finishSync(store.shardOwner("notes", index).id);

      expect(await pendingIngest).toEqual({ ingested: 0 });
      expect(run(store.rows("notes", "note"))).toEqual([]);
    });
  });

  it("does not re-subscribe a shard forgotten by a sibling tab mid-reconcileSync", async () => {
    const appOwner = testAppOwner();
    const saved = new Map<string, number>();
    const retention = {
      get: (scope: string) => saved.get(scope),
      set: (scope: string, first: number) => {
        saved.set(scope, first);
      },
    };
    const { db, store: tabA } = toyStore(appOwner, { retention });
    run(tabA.insert("chats", "chat", { id: "c0", text: "old" }));
    run(tabA.rotate("chats"));
    run(tabA.rotate("chats"));

    let pauseOnRead = 0;
    let releaseNotesRead: () => void = () => {
      throw new Error("expected paused read");
    };
    const pausedDb: typeof db = {
      ...db,
      readTable: (table) => {
        if (table === "shardPointer" && pauseOnRead > 0) {
          pauseOnRead -= 1;
          if (pauseOnRead === 0) {
            return Effect.callback((resume) => {
              releaseNotesRead = () => resume(db.readTable(table));
            });
          }
        }
        return db.readTable(table);
      },
    };
    const chatsBeforeNotes = {
      meta: toyScopes.meta,
      chats: toyScopes.chats,
      notes: toyScopes.notes,
    };
    const tabB = createShardStore<ToySchema, typeof chatsBeforeNotes>({
      db: pausedDb,
      appOwner,
      scopes: chatsBeforeNotes,
      retention,
    });
    run(tabB.reconcileSync());

    // A pointer change makes tab B read the pointers again; pause that read during reconcileSync.
    run(
      db.mutate([
        {
          kind: "upsert",
          table: "shardPointer",
          owner: appOwner,
          row: { id: shardPointerId("notes"), scope: "notes", index: 0 },
        },
      ]),
    );
    pauseOnRead = 1;
    const reconciling = Effect.runPromise(tabB.reconcileSync());
    await new Promise((resolve) => setTimeout(resolve));

    // Meanwhile tab A forgets shard 0 and advances shared retention.
    expect(run(tabA.forget("chats"))).toEqual([{ scope: "chats", index: 0 }]);

    releaseNotesRead();
    await reconciling;

    expect(db.usedOwners()).not.toContain(tabB.shardOwner("chats", 0).id);
  });

  it("physically deletes legacy rows below a persisted retention boundary on forget", () => {
    const appOwner = testAppOwner();
    const saved = new Map<string, number>([["chats", 1]]);
    const retention = {
      get: (scope: string) => saved.get(scope),
      set: (scope: string, first: number) => {
        saved.set(scope, first);
      },
    };
    const { db, store } = toyStore(appOwner, { retention });

    // Simulate an Evolu 7 device that previously forgot shard 0 in kv without deleting its rows.
    const legacyShard0 = store.shardOwner("chats", 0);
    run(
      db.mutate([
        {
          kind: "upsert",
          table: "chat",
          owner: legacyShard0,
          row: { id: "c0", text: "legacy" },
        },
      ]),
    );
    run(store.rotate("chats"));
    run(store.rotate("chats"));

    expect(run(store.forget("chats"))).toEqual([{ scope: "chats", index: 0 }]);
    expect(run(db.readTable("chat"))).toEqual([]);
    expect(run(store.forget("chats"))).toEqual([]);
  });

  describe("traces", () => {
    it("reports merged reads, each reconciliation with its trigger, and usage reads", async () => {
      const traces: StoreTrace[] = [];
      const { store } = toyStore(testAppOwner(), {
        onTrace: (trace) => traces.push(trace),
      });
      run(store.insert("notes", "note", note("a")));
      run(store.insert("notes", "note", note("b")));
      run(store.remove("notes", "note", "b"));
      run(store.rotate("notes"));
      run(store.update("notes", "note", "a", { title: "renamed" }));
      traces.length = 0;

      run(store.rows("notes", "note"));
      expect(traces).toContainEqual(
        expect.objectContaining({
          _tag: "RowsRead",
          scope: "notes",
          table: "note",
          sqlRows: 3,
          merged: 2,
          live: 1,
        }),
      );

      run(store.reconcileSync());
      const stop = store.followPointers(() => {});
      await new Promise((resolve) => setTimeout(resolve));
      stop();
      expect(
        traces.flatMap((trace) =>
          trace._tag === "ReconcileSync" ? [trace.trigger] : [],
        ),
      ).toEqual(["start", "pointers"]);

      run(store.maybeRotate("notes"));
      expect(traces).toContainEqual(
        expect.objectContaining({
          _tag: "UsageRead",
          scope: "notes",
          owner: store.shardOwner("notes", 1).id,
        }),
      );
    });

    it("reports how long a write waited for hydration", async () => {
      const traces: StoreTrace[] = [];
      const { db, store, appOwner } = toyStore(testAppOwner(), {
        holdSync: true,
        holdWritesUntilHydrated: true,
        onTrace: (trace) => traces.push(trace),
      });
      run(store.reconcileSync());
      const write = Effect.runPromise(
        store.insert("chats", "chat", { id: "c1", text: "hi" }),
      );
      db.finishSync(appOwner.id);
      for (const owner of run(store.syncOwners())) db.finishSync(owner.id);
      await write;
      expect(traces.filter((trace) => trace._tag === "WriteHeld")).toHaveLength(
        1,
      );
    });
  });
});
