import { Effect } from "effect";
import {
  run,
  testAppOwner,
  tick,
  toyScopes,
  toyStore,
  type ToySchema,
} from "../testing/toy";
import { ShardDbError, type Mutation } from "./ShardDb";
import {
  createShardStore,
  shardPointerId,
  type PointerRepair,
} from "./shardStore";

const note = (id: string, title = `title ${id}`) => ({ id, title });

describe("shard store", () => {
  describe("writes", () => {
    it("inserts into the active shard", () => {
      const { db, store } = toyStore();
      run(store.insert("notes", "note", note("a")));
      const rows = run(db.readTable("note"));
      expect(rows).toHaveLength(1);
      expect(rows[0]?.ownerId).toBe(store.shardOwner("notes", 0).id);
    });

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

    it("patches a row of the active shard in place", () => {
      const { db, store } = toyStore();
      run(store.insert("notes", "note", note("a")));
      run(store.update("notes", "note", "a", { body: "text" }));
      const rows = run(db.readTable("note"));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        id: "a",
        title: "title a",
        body: "text",
      });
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

    it("fails to update an unknown row", () => {
      const { store } = toyStore();
      const exit = run(Effect.exit(store.update("notes", "note", "nope", {})));
      expect(exit._tag).toBe("Failure");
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

    it("removes an already tombstoned row without another mutation", () => {
      const { db, store } = toyStore();
      run(store.insert("notes", "note", note("a")));
      run(store.rotate("notes"));
      run(store.update("notes", "note", "a", { title: "copied" }));
      run(store.remove("notes", "note", "a"));
      const before = run(db.readTable("note"));
      const usage = run(db.ownerUsage(store.shardOwner("notes", 1).id));
      run(store.remove("notes", "note", "a"));
      expect(run(db.readTable("note"))).toEqual(before);
      expect(run(db.ownerUsage(store.shardOwner("notes", 1).id))).toEqual(
        usage,
      );
      expect(run(store.rows("notes", "note"))).toEqual([]);
      expect(
        run(Effect.exit(store.remove("notes", "note", "unknown")))._tag,
      ).toBe("Failure");
    });

    it("writes a batch of inserts and updates in one mutation, copying old rows forward", () => {
      const { db, store } = toyStore();
      run(store.insert("notes", "note", { ...note("old"), body: "kept" }));
      run(store.rotate("notes"));
      run(store.insert("notes", "note", note("active")));
      const batches: Array<ReadonlyArray<Mutation>> = [];
      const recording = createShardStore<ToySchema, typeof toyScopes>({
        db: {
          ...db,
          mutate: (mutations) => {
            batches.push(mutations);
            return db.mutate(mutations);
          },
        },
        appOwner: store.appOwner,
        scopes: toyScopes,
      });

      run(
        recording.write("notes", "note", [
          { kind: "insert", row: note("fresh") },
          { kind: "update", id: "fresh", patch: { body: "same batch" } },
          { kind: "update", id: "old", patch: { title: "renamed" } },
          { kind: "update", id: "active", patch: { body: "patched" } },
          { kind: "update", id: "unknown", patch: { body: "skipped" } },
        ]),
      );

      const shard0 = store.shardOwner("notes", 0).id;
      const shard1 = store.shardOwner("notes", 1).id;
      expect(batches).toHaveLength(1);
      expect(
        batches[0]?.map(({ kind, owner }) => [
          kind,
          owner.id === shard1 ? 1 : 0,
        ]),
      ).toEqual([
        ["upsert", 1],
        ["update", 1],
        ["upsert", 1],
        ["update", 0],
        ["update", 1],
      ]);
      const rows = run(db.readTable("note"));
      expect(
        rows.find((row) => row.id === "old" && row.ownerId === shard0),
      ).toMatchObject({ isDeleted: 1 });
      expect(
        run(store.rows("notes", "note"))
          .map(({ id, title, body, ownerId }) => [id, title, body, ownerId])
          .sort(),
      ).toEqual([
        ["active", "title active", "patched", shard1],
        ["fresh", "title fresh", "same batch", shard1],
        ["old", "renamed", "kept", shard1],
      ]);
    });

    it("writes app-scope rows into the app owner", () => {
      const { db, store, appOwner } = toyStore();
      run(store.insert("meta", "setting", { id: "lang", value: "cs" }));
      expect(run(db.readTable("setting"))[0]?.ownerId).toBe(appOwner.id);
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
    it("does not rotate a fixed scope", () => {
      const { store } = toyStore();
      expect(run(store.maybeRotate("meta"))).toEqual({
        rotated: false,
        reason: "fixed",
      });
    });

    it("rotates once the mutation threshold is reached", () => {
      const { store } = toyStore();
      run(store.insert("notes", "note", note("a")));
      run(store.insert("notes", "note", note("b")));
      expect(run(store.maybeRotate("notes"))).toEqual({
        rotated: false,
        reason: "belowThreshold",
      });
      run(store.insert("notes", "note", note("c")));
      expect(run(store.maybeRotate("notes"))).toEqual({
        rotated: true,
        index: 1,
      });
      expect(run(store.activeIndex("notes"))).toBe(1);
    });

    it("rotates once the byte threshold is reached", () => {
      const { store } = toyStore();
      run(store.insert("notes", "note", note("a", "x".repeat(1_000))));
      expect(run(store.maybeRotate("notes"))).toMatchObject({ rotated: true });
    });

    it("honors the cooldown between rotations", () => {
      const { store } = toyStore();
      const fill = () =>
        ["a", "b", "c"].forEach((id) =>
          run(store.insert("notes", "note", note(id))),
        );
      fill();
      tick(1);
      expect(run(store.maybeRotate("notes"))).toMatchObject({ rotated: true });
      fill();
      expect(run(store.maybeRotate("notes"))).toEqual({
        rotated: false,
        reason: "cooldown",
      });
      tick(1_000);
      expect(run(store.maybeRotate("notes"))).toEqual({
        rotated: true,
        index: 2,
      });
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
    it("includes the app owner and every shard of a never-forget scope", () => {
      const { db, store, appOwner } = toyStore();
      run(store.rotate("notes"));
      run(store.rotate("notes"));
      run(store.reconcileSync());
      const used = new Set(db.usedOwners());
      expect(used.has(appOwner.id)).toBe(true);
      for (const index of [0, 1, 2])
        expect(used.has(store.shardOwner("notes", index).id)).toBe(true);
    });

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
  });

  it("persists retention on the first observation and only when it changes", () => {
    const { db, appOwner } = toyStore();
    const writes: Array<{ scope: string; first: number }> = [];
    const store = createShardStore<ToySchema, typeof toyScopes>({
      db,
      appOwner,
      scopes: toyScopes,
      retention: {
        get: () => undefined,
        set: (scope, first) => {
          writes.push({ scope, first });
        },
      },
    });
    run(store.insert("chats", "chat", { id: "a", text: "first" }));
    expect(writes).toEqual([{ scope: "chats", first: 0 }]);
    run(store.insert("chats", "chat", { id: "b", text: "second" }));
    run(store.update("chats", "chat", "a", { text: "edited" }));
    run(store.hydrated);
    expect(writes).toEqual([{ scope: "chats", first: 0 }]);
    run(store.rotate("chats"));
    run(store.rotate("chats"));
    run(store.forget("chats"));
    expect(writes).toEqual([
      { scope: "chats", first: 0 },
      { scope: "chats", first: 1 },
    ]);
    run(store.insert("chats", "chat", { id: "c", text: "after forget" }));
    run(store.forget("chats"));
    expect(writes).toHaveLength(2);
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

  it("does not re-subscribe a deleted shard when a sibling tab boots mid-forget", async () => {
    const { db, store: seedStore, appOwner } = toyStore();
    run(seedStore.insert("chats", "chat", { id: "s0", text: "zero" }));
    run(seedStore.rotate("chats"));
    run(seedStore.insert("chats", "chat", { id: "s1", text: "one" }));
    run(seedStore.rotate("chats"));
    run(seedStore.insert("chats", "chat", { id: "s2", text: "two" }));

    const saved = new Map<string, number>();
    const retention = {
      get: (scope: string) => saved.get(scope),
      set: (scope: string, first: number) => {
        saved.set(scope, first);
      },
    };
    const tabA = createShardStore<ToySchema, typeof toyScopes>({
      db,
      appOwner,
      scopes: toyScopes,
      retention,
    });
    run(tabA.reconcileSync());

    let releaseRead: (() => void) | undefined;
    const delayedDb = {
      ...db,
      readTable: <T extends keyof ToySchema & string>(table: T) =>
        table === "chat"
          ? Effect.promise(async () => {
              await new Promise<void>((resolve) => {
                releaseRead = resolve;
              });
              return run(db.readTable(table));
            })
          : db.readTable(table),
    };
    const openingTab = createShardStore<ToySchema, typeof toyScopes>({
      db: delayedDb,
      appOwner,
      scopes: toyScopes,
      retention,
    });
    const opening = Effect.runPromise(openingTab.reconcileSync());
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Tab A forgets shard 0 while openingTab's initial readTable is in flight.
    expect(run(tabA.forget("chats"))).toEqual([{ scope: "chats", index: 0 }]);
    expect(saved.get("chats")).toBe(1);
    releaseRead?.();
    await opening;

    expect(
      (await Effect.runPromise(openingTab.visibleShards("chats"))).map(
        (s) => s.index,
      ),
    ).toEqual([1, 2]);
    expect(db.usedOwners()).not.toContain(seedStore.shardOwner("chats", 0).id);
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

  it("does not retain provisional windows while a fresh device hydrates pointers", () => {
    const { db, appOwner } = toyStore();
    const store = createShardStore<ToySchema, typeof toyScopes>({
      db,
      appOwner,
      scopes: toyScopes,
    });
    for (const index of [0, 1, 3]) {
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
      run(store.reconcileSync());
    }
    expect(
      run(store.visibleShards("chats")).map((shard) => shard.index),
    ).toEqual([2, 3]);
    run(store.hydrated);
    run(
      db.mutate([
        {
          kind: "upsert",
          table: "shardPointer",
          owner: appOwner,
          row: { id: shardPointerId("chats"), scope: "chats", index: 5 },
        },
      ]),
    );
    expect(
      run(store.visibleShards("chats")).map((shard) => shard.index),
    ).toEqual([2, 3, 4, 5]);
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

    it("needs the app owner and then every shard its pointers make visible", async () => {
      const toy = toyStore(testAppOwner(), { holdSync: true });
      const { db, store, appOwner } = toy;
      for (const owner of run(store.syncOwners()))
        if (owner.id !== appOwner.id) db.finishSync(owner.id);
      expect(await hydrated(store)).toBe(false);

      setPointer(toy, 3);
      db.finishSync(appOwner.id);
      expect(await hydrated(store)).toBe(false);

      for (const owner of run(store.syncOwners())) db.finishSync(owner.id);
      expect(await hydrated(store)).toBe(true);
    });

    it("notifies once", async () => {
      const { db, store } = toyStore(testAppOwner(), { holdSync: true });
      let notified = 0;
      store.subscribeHydration(() => {
        notified += 1;
      });
      await settle();
      expect(notified).toBe(0);

      for (const owner of run(store.syncOwners())) db.finishSync(owner.id);
      await settle();
      expect(notified).toBe(1);
      db.finishSync(testAppOwner(9).id);
      await settle();
      expect(notified).toBe(1);
    });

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

    it("pins retention only once the pointers are known", async () => {
      const writes: Array<{ scope: string; first: number }> = [];
      const toy = toyStore(testAppOwner(), {
        holdSync: true,
        retention: {
          get: () => undefined,
          set: (scope, first) => {
            writes.push({ scope, first });
          },
        },
      });
      const { db, store, appOwner } = toy;
      const hydration = new Promise((resolve) =>
        store.subscribeHydration(() => resolve(undefined)),
      );
      run(store.reconcileSync());
      await settle();
      expect(writes).toEqual([]);

      setPointer(toy, 3);
      db.finishSync(appOwner.id);
      for (const owner of run(store.syncOwners())) db.finishSync(owner.id);
      await hydration;
      expect(writes).toEqual([{ scope: "chats", first: 2 }]);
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

    it("staggers retired background shards in batches when backgroundSubscribe is configured", async () => {
      const appOwner = testAppOwner();
      const { db } = toyStore(appOwner, { holdSync: true });
      run(
        db.mutate([
          {
            kind: "upsert",
            table: "shardPointer",
            owner: appOwner,
            row: { id: shardPointerId("notes"), scope: "notes", index: 6 },
          },
        ]),
      );

      const batches: Array<ReadonlyArray<string>> = [];
      const store = createShardStore<ToySchema, typeof toyScopes>({
        db,
        appOwner,
        scopes: toyScopes,
        backgroundSubscribe: {
          batchSize: 2,
          delayMs: 10,
          onBatchSubscribed: (owners) => batches.push(owners),
        },
      });
      run(store.reconcileSync());

      // Hydrate on priority owners (appOwner, chats/0, notes/5, notes/6).
      for (const owner of run(store.hydrationOwners())) db.finishSync(owner.id);
      await settle();
      expect(await hydrated(store)).toBe(true);

      // Retired shards 0..4 are queued instead of subscribed all at once.
      expect(db.usedOwners()).not.toContain(store.shardOwner("notes", 0).id);

      // A follow-up reconcileSync while draining does not flush all retired shards synchronously.
      run(store.reconcileSync());
      expect(db.usedOwners()).not.toContain(store.shardOwner("notes", 4).id);

      await new Promise((resolve) => setTimeout(resolve, 80));
      for (let index = 0; index <= 4; index += 1) {
        expect(db.usedOwners()).toContain(store.shardOwner("notes", index).id);
      }
      expect(batches).toHaveLength(1);
    });

    it("keeps drained background shards subscribed when reconciling again before hydration is checked", async () => {
      const appOwner = testAppOwner();
      const { db } = toyStore(appOwner, { holdSync: true });
      run(
        db.mutate([
          {
            kind: "upsert",
            table: "shardPointer",
            owner: appOwner,
            row: { id: shardPointerId("notes"), scope: "notes", index: 6 },
          },
        ]),
      );
      let unsubscribed = 0;
      const store = createShardStore<ToySchema, typeof toyScopes>({
        db: {
          ...db,
          useOwner: (owner) => {
            const unuse = db.useOwner(owner);
            return () => {
              unsubscribed += 1;
              unuse();
            };
          },
        },
        appOwner,
        scopes: toyScopes,
        backgroundSubscribe: { batchSize: 2, delayMs: 1 },
      });
      for (const owner of run(store.hydrationOwners())) db.finishSync(owner.id);

      run(store.reconcileSync());
      await new Promise((resolve) => setTimeout(resolve, 20));
      run(store.reconcileSync());

      for (let index = 0; index <= 6; index += 1)
        expect(db.usedOwners()).toContain(store.shardOwner("notes", index).id);
      expect(unsubscribed).toBe(0);
    });

    it("includes shards rotated while offline in a returning device's hydration set", async () => {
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

      const store = createShardStore<ToySchema, typeof toyScopes>({
        db,
        appOwner,
        scopes: toyScopes,
      });
      run(store.reconcileSync());

      // Another device rotated notes from 4 to 7 while this device was closed.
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
      db.finishSync(appOwner.id);

      const blockingIds = run(store.hydrationOwners()).map((o) => o.id);
      expect(blockingIds).toContain(store.shardOwner("notes", 4).id);
      expect(blockingIds).toContain(store.shardOwner("notes", 5).id);
      expect(blockingIds).toContain(store.shardOwner("notes", 6).id);
      expect(blockingIds).toContain(store.shardOwner("notes", 7).id);
      expect(blockingIds).not.toContain(store.shardOwner("notes", 0).id);
      expect(blockingIds).not.toContain(store.shardOwner("notes", 3).id);

      // Still unhydrated until shards 4..7 finish syncing.
      db.finishSync(store.shardOwner("chats", 0).id);
      db.finishSync(store.shardOwner("notes", 6).id);
      db.finishSync(store.shardOwner("notes", 7).id);
      expect(await hydrated(store)).toBe(false);

      db.finishSync(store.shardOwner("notes", 4).id);
      db.finishSync(store.shardOwner("notes", 5).id);
      expect(await hydrated(store)).toBe(true);
    });

    it("waits for every visible shard on a restored device (holdWritesUntilHydrated)", async () => {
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

      const store = createShardStore<ToySchema, typeof toyScopes>({
        db,
        appOwner,
        scopes: toyScopes,
        holdWritesUntilHydrated: true,
      });
      run(store.reconcileSync());

      const blockingIds = run(store.hydrationOwners()).map((o) => o.id);
      for (let i = 0; i <= 4; i += 1) {
        expect(blockingIds).toContain(store.shardOwner("notes", i).id);
      }
      db.finishSync(appOwner.id);
      db.finishSync(store.shardOwner("chats", 0).id);
      db.finishSync(store.shardOwner("notes", 3).id);
      db.finishSync(store.shardOwner("notes", 4).id);
      expect(await hydrated(store)).toBe(false);
    });

    it("skips table scans when persisted retention is present and reads shardPointer once per pass", () => {
      const appOwner = testAppOwner();
      const { db } = toyStore(appOwner);
      const reads: string[] = [];
      const trackedDb: typeof db = {
        ...db,
        readTable: (table) => {
          reads.push(table);
          return db.readTable(table);
        },
      };
      const store = createShardStore<ToySchema, typeof toyScopes>({
        db: trackedDb,
        appOwner,
        scopes: toyScopes,
        retention: {
          get: (scope) => (scope === "chats" ? 0 : undefined),
          set: () => {},
        },
      });
      run(store.reconcileSync());
      expect(reads).toEqual(["shardPointer"]);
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

    it("leaves the pointer alone when the next shard is empty", async () => {
      const toy = toyStore();
      seedNotes(toy, [0]);
      run(toy.store.reconcileSync());
      expect(await Effect.runPromise(toy.store.repairPointers())).toEqual([]);
      expect(pointerOf(toy)).toBeUndefined();
      expect(toy.db.usedOwners()).not.toContain(
        toy.store.shardOwner("notes", 1).id,
      );
    });

    it("waits while the relay does not answer for a probed shard", async () => {
      const toy = toyStore(testAppOwner(), { holdSync: true });
      const { db, store } = toy;
      seedNotes(toy, [1]);
      run(store.reconcileSync());
      let repairs: ReadonlyArray<PointerRepair> | undefined;
      void Effect.runPromise(store.repairPointers()).then((result) => {
        repairs = result;
      });
      for (const owner of run(store.syncOwners())) db.finishSync(owner.id);
      await settle();
      expect(repairs).toBeUndefined();
      expect(run(store.activeIndex("notes"))).toBe(0);

      await answerUsedOwners(db);
      await answerUsedOwners(db);
      expect(repairs).toEqual([{ scope: "notes", from: 0, to: 1 }]);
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

  describe("forget", () => {
    it("deletes shards that fell out of the window locally", () => {
      const { db, store } = toyStore();
      run(store.insert("chats", "chat", { id: "old", text: "hi" }));
      for (let i = 0; i < 2; i += 1) run(store.rotate("chats"));
      run(store.insert("chats", "chat", { id: "new", text: "yo" }));
      expect(run(store.forget())).toEqual([{ scope: "chats", index: 0 }]);
      expect(run(db.readTable("chat")).map((row) => row.id)).toEqual(["new"]);
      expect(db.usedOwners()).not.toContain(store.shardOwner("chats", 0).id);
      // Repeating forget does not delete shard 0 a second time.
      expect(run(store.forget())).toEqual([]);
    });

    it("syncs retention across two stores sharing storage when one forgets a shard", () => {
      const { db, appOwner } = toyStore();
      const saved = new Map<string, number>();
      const retention = {
        get: (scope: string) => saved.get(scope),
        set: (scope: string, first: number) => {
          saved.set(scope, first);
        },
      };
      const tabA = createShardStore<ToySchema, typeof toyScopes>({
        db,
        appOwner,
        scopes: toyScopes,
        retention,
      });
      const tabB = createShardStore<ToySchema, typeof toyScopes>({
        db,
        appOwner,
        scopes: toyScopes,
        retention,
      });
      run(tabA.insert("chats", "chat", { id: "old", text: "hi" }));
      run(tabB.reconcileSync());
      for (let i = 0; i < 2; i += 1) run(tabA.rotate("chats"));
      run(tabA.insert("chats", "chat", { id: "new", text: "yo" }));
      expect(run(tabB.visibleShards("chats")).map((s) => s.index)).toEqual([
        0, 1, 2,
      ]);

      let tabBNotified = 0;
      tabB.subscribe("chats", () => {
        tabBNotified += 1;
      });
      expect(run(tabA.forget("chats"))).toEqual([{ scope: "chats", index: 0 }]);
      expect(tabBNotified).toBeGreaterThan(0);
      expect(run(tabB.visibleShards("chats")).map((s) => s.index)).toEqual([
        1, 2,
      ]);
      // A subsequent write in Tab B must not roll stored retention back down.
      run(tabB.insert("chats", "chat", { id: "after", text: "later" }));
      expect(saved.get("chats")).toBe(1);
    });

    it("forgets nothing for never-forget scopes", () => {
      const { store } = toyStore();
      for (let i = 0; i < 3; i += 1) run(store.rotate("notes"));
      expect(run(store.forget())).toEqual([]);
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

    it("does not wait when there is nothing to ingest", () => {
      const { store } = toyStore(testAppOwner(), { holdSync: true });
      expect(run(store.ingest("notes", "note", []))).toEqual({ ingested: 0 });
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

  it("subscribes restored pointers that arrive before the first watcher read", async () => {
    const { db, store, appOwner } = toyStore();
    run(store.reconcileSync());
    run(
      db.mutate([
        {
          kind: "upsert",
          table: "shardPointer",
          owner: appOwner,
          row: { id: shardPointerId("notes"), scope: "notes", index: 2 },
        },
      ]),
    );
    const rotations: Array<{ scope: string; index: number }> = [];
    const stop = store.followPointers((rotation) => rotations.push(rotation));
    await new Promise((resolve) => setTimeout(resolve));
    expect(db.usedOwners()).toContain(store.shardOwner("notes", 2).id);
    expect(rotations).toEqual([]);
    stop();
  });

  it("reports pointer changes and subscribes the new shard", async () => {
    const { db, store } = toyStore();
    const rotations: Array<{ scope: string; index: number }> = [];
    const stop = store.followPointers((rotation) => rotations.push(rotation));
    await Promise.resolve();
    run(store.rotate("notes"));
    await new Promise((resolve) => setTimeout(resolve));
    expect(rotations).toEqual([{ scope: "notes", index: 1 }]);
    expect(db.usedOwners()).toContain(store.shardOwner("notes", 1).id);
    stop();
    run(store.rotate("notes"));
    await new Promise((resolve) => setTimeout(resolve));
    expect(rotations).toHaveLength(1);
  });

  it("notifies subscribers of the scope's tables", () => {
    const { store } = toyStore();
    let calls = 0;
    const unsubscribe = store.subscribe("notes", () => {
      calls += 1;
    });
    run(store.insert("notes", "note", note("a")));
    run(store.insert("chats", "chat", { id: "c", text: "x" }));
    unsubscribe();
    run(store.insert("notes", "note", note("b")));
    expect(calls).toBe(1);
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

    // Pause tab B on its single shardPointer read during reconcileSync.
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
});
