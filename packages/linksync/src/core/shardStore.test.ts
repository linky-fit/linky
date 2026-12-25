import { Effect } from "effect";
import {
  run,
  testAppOwner,
  toyScopes,
  toyStore,
  type ToySchema,
} from "../testing/toy";
import { ShardDbError } from "./ShardDb";
import { createShardStore, shardPointerId } from "./shardStore";

const note = (id: string, title = `title ${id}`) => ({ id, title });

const setPointer = (
  { db, appOwner }: Pick<ReturnType<typeof toyStore>, "db" | "appOwner">,
  scope: string,
  index: number,
) =>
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

describe("shard store", () => {
  describe("writes", () => {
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

    it("does not rotate a fresh shard on the previous shard's burst usage", () => {
      const { store } = toyStore(undefined, {
        onTrace: (event) => {
          if (event._tag === "UsageRead") run(store.rotate("notes"));
        },
      });
      run(store.insert("notes", "note", note("a", "x".repeat(2_000))));
      expect(run(store.maybeRotate("notes")).rotated).toBe(false);
      expect(run(store.activeIndex("notes"))).toBe(1);
    });

    it("waits out the cooldown until the shard holds the burst bytes", () => {
      const { store } = toyStore();
      run(store.rotate("notes"));
      run(store.insert("notes", "note", note("a", "x".repeat(1_000))));
      expect(run(store.maybeRotate("notes"))).toEqual({
        rotated: false,
        reason: "cooldown",
      });
      run(store.insert("notes", "note", note("b", "x".repeat(1_000))));
      expect(run(store.maybeRotate("notes"))).toMatchObject({ rotated: true });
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

  describe("hydration", () => {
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

      setPointer(toy, "chats", 3);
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

    describe("restoring an account with many shards", () => {
      const restoringStore = () => {
        const toy = toyStore(testAppOwner(), {
          holdSync: true,
          holdWritesUntilHydrated: true,
          backgroundSubscribe: { batchSize: 4, delayMs: 250 },
        });
        setPointer(toy, "notes", 11);
        run(toy.store.reconcileSync());
        const inOrder = [
          toy.appOwner.id,
          ...Array.from(
            { length: 12 },
            (_, index) => toy.store.shardOwner("notes", index).id,
          ),
          toy.store.shardOwner("chats", 0).id,
        ];
        return { ...toy, inOrder };
      };

      it("asks for a few shards at a time in the registry's order, and for the next one per shard that arrived", () => {
        const { db, inOrder } = restoringStore();
        expect(db.usedOwners()).toEqual(inOrder.slice(0, 8));
        for (const ownerId of inOrder.slice(0, 3)) db.finishSync(ownerId);
        expect(db.usedOwners()).toEqual(inOrder.slice(0, 11));
      });

      it("asks for the whole account around a shard no relay answers, and holds writes until it is answered", async () => {
        const { db, store, inOrder } = restoringStore();
        const write = Effect.runPromise(
          store.insert("notes", "note", note("n1")),
        );
        const [silent, ...answering] = inOrder.toSpliced(0, 1);
        db.finishSync(store.appOwner.id);
        for (const ownerId of answering) db.finishSync(ownerId);
        expect(db.usedOwners()).toEqual(inOrder);
        await settle();
        expect(await hydrated(store)).toBe(false);
        expect(run(db.readTable("note"))).toEqual([]);

        if (silent !== undefined) db.finishSync(silent);
        await write;
        expect(run(db.readTable("note"))).toHaveLength(1);
      });

      it("keeps asking for more while nothing is answered at all", () => {
        vi.useFakeTimers();
        onTestFinished(() => void vi.useRealTimers());
        const { db, inOrder } = restoringStore();
        vi.advanceTimersByTime(4_999);
        expect(db.usedOwners()).toEqual(inOrder.slice(0, 8));
        vi.advanceTimersByTime(1);
        expect(db.usedOwners()).toEqual(inOrder.slice(0, 12));
        vi.advanceTimersByTime(5_000);
        expect(db.usedOwners()).toEqual(inOrder);
      });
    });

    it("completes a scope once its retired shards synced, and again after a new shard did", async () => {
      const toy = toyStore(testAppOwner(), { holdSync: true });
      const { db, store } = toy;
      const pointTo = (index: number) => setPointer(toy, "notes", index);
      const complete = (scope: "notes" | "chats") =>
        Effect.runPromise(store.complete(scope));
      pointTo(3);
      run(store.reconcileSync());
      const answers: boolean[] = [];
      const stop = store.subscribeComplete("notes", () => {
        void complete("notes").then((answer) => answers.push(answer));
      });

      for (const owner of run(store.hydrationOwners())) db.finishSync(owner.id);
      db.finishSync(store.shardOwner("notes", 1).id);
      await settle();
      expect(await hydrated(store)).toBe(true);
      expect(await complete("notes")).toBe(false);
      expect(answers).toEqual([]);

      db.finishSync(store.shardOwner("notes", 0).id);
      await settle();
      expect(answers).toEqual([true]);

      pointTo(5);
      await settle();
      expect(answers).toEqual([true, false]);
      db.finishSync(store.shardOwner("notes", 5).id);
      await settle();
      expect(await complete("chats")).toBe(true);
      expect(answers).toEqual([true, false]);
      db.finishSync(store.shardOwner("notes", 4).id);
      await settle();
      expect(answers).toEqual([true, false, true]);

      stop();
      pointTo(6);
      await settle();
      expect(answers).toEqual([true, false, true]);
    });

    it("does not hydrate from a pointer snapshot read before the app owner finished syncing", async () => {
      const appOwner = testAppOwner();
      const { db } = toyStore(appOwner, { holdSync: true });
      setPointer({ db, appOwner }, "notes", 4);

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
      setPointer({ db, appOwner }, "notes", 7);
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

  it("keeps reading and writing the shard it saw active after a pointer drop, until repair raises the pointer again", async () => {
    const toy = toyStore();
    const { db, store } = toy;
    setPointer(toy, "notes", 2);
    run(store.insert("notes", "note", note("a")));
    setPointer(toy, "notes", 1);

    expect(run(store.rows("notes", "note")).map((row) => row.id)).toEqual([
      "a",
    ]);
    run(store.insert("notes", "note", note("b")));
    expect(run(db.readTable("note")).map((row) => row.ownerId)).toEqual([
      store.shardOwner("notes", 2).id,
      store.shardOwner("notes", 2).id,
    ]);
    expect(await Effect.runPromise(store.repairPointers())).toEqual([
      { scope: "notes", from: 1, to: 2 },
    ]);
    expect(
      run(db.readTable("shardPointer")).find((row) => row.scope === "notes")
        ?.index,
    ).toBe(2);
  });

  describe("pointer repair", () => {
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
    setPointer({ db, appOwner }, "notes", 0);
    pauseOnRead = 1;
    const reconciling = Effect.runPromise(tabB.reconcileSync());
    await new Promise((resolve) => setTimeout(resolve));

    // Meanwhile tab A forgets shard 0 and advances shared retention.
    expect(run(tabA.forget("chats"))).toEqual([{ scope: "chats", index: 0 }]);

    releaseNotesRead();
    await reconciling;

    expect(db.usedOwners()).not.toContain(tabB.shardOwner("chats", 0).id);
  });
});
