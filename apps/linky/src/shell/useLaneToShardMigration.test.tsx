import {
  createId,
  createLinkyStore,
  makeSettingsRepository,
  shardPointerId,
  type LinkyStore,
} from "@linky-fit/linksync";
import { Effect, Layer } from "effect";
import { act, Suspense, use } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { LANE_MIGRATION_DONE_STORAGE_KEY } from "@linky-fit/linky-core/lib/laneToShardMigration";
import { KeyValueStore } from "@linky-fit/linkshu";
import {
  browserLeaseLocks,
  makeLocalStorageKeyValueStore,
} from "../platform/linkshuStore.web";
import { acquireWalletWorkGuard } from "../platform/pwaUpdate.web";

/** This page's wallet store, its leases held under the update's wallet-work guard. */
const localStorageKeyValueStore = Layer.sync(KeyValueStore, () =>
  makeLocalStorageKeyValueStore(browserLeaseLocks(), acquireWalletWorkGuard),
);
import { localStorageKv } from "../platform/browserStorage.web";

const legacy = vi.hoisted(() => ({
  store: Promise.resolve<LinkyStore | null>(null),
  tables: new Map<string, ReadonlyArray<Readonly<Record<string, unknown>>>>(),
  loaded: new Array<string>(),
  memoryOnly: false,
  seed: Promise.resolve<string | null>(null),
  readStoredSlip39Seed: vi.fn(),
  useOwner: vi.fn(),
  laneOwners: new Array<unknown>(),
  queryListeners: new Set<() => void>(),
  subscribeQuery: vi.fn(() => (listener: () => void) => {
    legacy.queryListeners.add(listener);
    return () => legacy.queryListeners.delete(listener);
  }),
  /** Two fake relays: a requested owner completes a round on the first at once unless held; the second lags while `lagging`. */
  relay: {
    held: false,
    heldOwners: new Set<string>(),
    lagging: false,
    requested: new Set<string>(),
    completeAt: new Map<string, number>(),
    listeners: new Set<() => void>(),
  },
  answerRelay: () => {
    for (const ownerId of legacy.relay.requested) {
      if (legacy.relay.heldOwners.has(ownerId)) continue;
      legacy.relay.completeAt.set(ownerId, Date.now() + 1);
      legacy.relay.requested.delete(ownerId);
    }
    for (const listener of legacy.relay.listeners) listener();
  },
  syncState: {
    get: () => ({
      transports: [],
      tenants: [
        {
          type: "Active",
          name: "linky-test",
          owners: [...legacy.relay.completeAt].map(([ownerId, completeAt]) => ({
            type: "Writable",
            ownerId,
            routes: [
              { type: "Complete", completeAt },
              legacy.relay.lagging
                ? { type: "Pending", completeAt: null }
                : { type: "Complete", completeAt },
            ],
          })),
        },
      ],
    }),
    subscribe: (listener: () => void) => {
      legacy.relay.listeners.add(listener);
      return () => legacy.relay.listeners.delete(listener);
    },
  },
  update: vi.fn(
    (
      _table: string,
      _row: unknown,
      options?: {
        owner?: unknown;
        onSuccess?: () => void;
        onError?: (error: unknown) => void;
      },
    ) => {
      options?.onSuccess?.();
      return { ok: true };
    },
  ),
  reportAppLog: vi.fn(),
  reportInspectorRows: vi.fn(),
  evolu: {
    name: "linky-test",
    requestSync: (ownerId: string) => {
      legacy.relay.requested.add(ownerId);
      if (!legacy.relay.held) legacy.answerRelay();
    },
    loadQuery: (table: string) => {
      legacy.loaded.push(table);
      return Promise.resolve(legacy.tables.get(table) ?? []);
    },
    subscribeQuery: () => legacy.subscribeQuery(),
    useOwner: (owner: unknown) => legacy.useOwner(owner),
    update: (...args: Parameters<typeof legacy.update>) =>
      legacy.update(...args),
  },
}));

vi.mock("@linky-fit/linky-core/react/settings/evolu", () => ({
  useOpenedEvolu: () => ({
    evolu: legacy.evolu,
    run: { deps: { syncState: legacy.syncState } },
    hasEvoluRelay: true,
    memoryOnly: legacy.memoryOnly,
  }),
}));
vi.mock(
  "@linky-fit/linky-core/lib/laneToShardMigration",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    deriveLegacyLaneOwners: () => Promise.resolve(legacy.laneOwners),
  }),
);
vi.mock("@linky-fit/linky-core/lib/legacyLaneQueries", () => {
  const query = (table: string) => () => table;
  return {
    loadLegacyRows: (_: unknown, table: string) =>
      legacy.evolu.loadQuery(table),
    cashuOperationsAllQuery: "cashuOperation",
    cashuProofsAllQuery: "cashuProof",
    cashuTokensAllQuery: "cashuToken",
    contactsAllQuery: "contact",
    createLegacyChangeCountQuery: query("legacyChanges"),
    createLegacyUnspentProofCopiesQuery: query("legacyUnspentProofCopies"),
    nostrIdentitiesAllQuery: "nostrIdentity",
    nostrMessagesAllQuery: "nostrMessage",
    nostrReactionsAllQuery: "nostrReaction",
    ownerMetaAllQuery: "ownerMeta",
    transactionsAllQuery: "transaction",
  };
});
vi.mock("@linky-fit/linky-core/react/useLinksync", () => ({
  useLinkyStore: () => use(legacy.store),
}));
vi.mock("@linky-fit/linky-core/inspector/appLog", () => ({
  reportAppLog: legacy.reportAppLog,
}));
vi.mock("@linky-fit/linky-core/inspector/inspector", () => ({
  getInspectorEmissionEnabled: () => true,
  reportInspectorRows: legacy.reportInspectorRows,
}));

const legacyRow = (ownerId: string, row: Record<string, unknown>) => ({
  ownerId,
  createdAt: "2023-11-14T22:13:20.000Z",
  updatedAt: "2023-11-14T22:13:20.000Z",
  isDeleted: null,
  ...row,
});

/** Mounts the hook the way AppShell does and exposes whether the screen is up. */
const mountMigration = async () => {
  // A fresh module per test: the hook shares one boot run per page load.
  const { useLaneToShardMigration } =
    await import("@linky-fit/linky-core/react/migrations/useLaneToShardMigration");
  const screen = { migrating: false };
  const Probe = ({ onState }: { onState: (migrating: boolean) => void }) => {
    onState(
      useLaneToShardMigration({
        keyValueStore: localStorageKeyValueStore,
        kv: localStorageKv,
        readSlip39Seed: () => legacy.readStoredSlip39Seed(),
      }),
    );
    return null;
  };
  const view = await renderIntoDocument(
    <Suspense fallback={null}>
      <Probe
        onState={(migrating) => {
          screen.migrating = migrating;
        }}
      />
    </Suspense>,
  );
  await act(async () => {});
  return { screen, view };
};

const doneFlag = () => localStorage.getItem(LANE_MIGRATION_DONE_STORAGE_KEY);

const recordedChanges = (store: LinkyStore) =>
  Effect.runSync(makeSettingsRepository(store).get("legacyLaneChanges"));

/** A fresh device of an account whose messages pointer stands at 4 and whose record says `recorded` lane changes were ingested. */
const restoredStore = async (recorded: number) => {
  const restored = makeTestLinkyStore(1);
  for (let rotation = 0; rotation < 4; rotation += 1)
    await Effect.runPromise(restored.store.rotate("messages"));
  await Effect.runPromise(
    makeSettingsRepository(restored.store).set("legacyLaneChanges", recorded),
  );
  return restored;
};

const legacyMessage = (ownerId: string, contactId: string, content: string) =>
  legacyRow(ownerId, {
    id: createId(),
    contactId,
    direction: "in",
    content,
    wrapId: `wrap-${content}`,
    createdAtSec: 1_700_000_000,
  });

const shardMessages = (store: LinkyStore) =>
  Effect.runSync(store.rows("messages", "message")).map((row) => row.content);

beforeEach(() => {
  vi.resetModules();
  legacy.tables.clear();
  legacy.loaded = [];
  legacy.memoryOnly = false;
  legacy.seed = Promise.resolve(null);
  legacy.readStoredSlip39Seed.mockReset();
  legacy.readStoredSlip39Seed.mockImplementation(() => legacy.seed);
  legacy.useOwner.mockClear();
  legacy.laneOwners = [];
  legacy.queryListeners.clear();
  legacy.subscribeQuery.mockClear();
  legacy.relay.held = false;
  legacy.relay.heldOwners.clear();
  legacy.relay.lagging = false;
  legacy.relay.requested.clear();
  legacy.relay.completeAt.clear();
  legacy.relay.listeners.clear();
  legacy.update.mockClear();
  legacy.update.mockImplementation((_table, _row, options) => {
    options?.onSuccess?.();
    return { ok: true };
  });
  legacy.reportAppLog.mockClear();
  legacy.reportInspectorRows.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe("useLaneToShardMigration", () => {
  it("holds the done marker and the shard copy until the Evolu relay syncs the lane rows", async () => {
    const { appOwner, db, store } = makeTestLinkyStore(1, { holdSync: true });
    legacy.store = Promise.resolve(store);
    legacy.tables.set("contact", [
      legacyRow(appOwner.id, { id: createId(), name: "Held contact" }),
    ]);
    const shardContacts = () =>
      Effect.runSync(store.rows("contacts", "contact")).map((row) => row.name);

    const { view } = await mountMigration();
    expect(doneFlag()).toBeNull();
    expect(shardContacts()).toEqual([]);

    await act(async () => {
      for (const owner of Effect.runSync(store.syncOwners()))
        db.finishSync(owner.id);
    });
    await vi.waitFor(() => expect(doneFlag()).toBe("1"));
    expect(shardContacts()).toEqual(["Held contact"]);
    await view.unmount();
  });

  it("asks for the whole account at once on a restoring device with lane rows, and in steps without", async () => {
    const { appOwner, db } = makeTestLinkyStore(1, { holdSync: true });
    Effect.runSync(
      db.mutate([
        {
          kind: "upsert",
          table: "shardPointer",
          owner: appOwner,
          row: {
            id: shardPointerId("transactions"),
            scope: "transactions",
            index: 20,
          },
        },
      ]),
    );
    const store = createLinkyStore(db, appOwner, {
      holdWritesUntilHydrated: true,
      backgroundSubscribe: { batchSize: 4, delayMs: 250 },
    });
    legacy.store = Promise.resolve(store);
    localStorage.setItem(
      `linky.shards.awaitingFirstHydration.${appOwner.id}`,
      "1",
    );
    Effect.runSync(store.reconcileSync());
    const account = Effect.runSync(store.syncOwners()).length;

    const withoutLanes = await mountMigration();
    expect(store.subscribedOwners().length).toBeLessThan(account);
    await withoutLanes.view.unmount();

    vi.resetModules();
    localStorage.removeItem(LANE_MIGRATION_DONE_STORAGE_KEY);
    legacy.tables.set("legacyChanges", [{ changes: 1 }]);
    const { screen, view } = await mountMigration();
    await vi.waitFor(() =>
      expect(store.subscribedOwners()).toHaveLength(account),
    );
    expect(screen.migrating).toBe(true);
    await view.unmount();
  });

  it("marks a legacy proof spent once its shard copy is spent", async () => {
    const { appOwner, store } = makeTestLinkyStore(1);
    legacy.store = Promise.resolve(store);
    const proof = {
      id: createId<"CashuProof">(),
      mint: "https://mint.example",
      unit: "sat",
      keysetId: "00legacy",
      amount: 8,
      secret: "legacy-proof",
      c: `02${"ab".repeat(32)}`,
      dleq: null,
      operationId: null,
    };
    legacy.tables.set("legacyUnspentProofCopies", [
      legacyRow(appOwner.id, { id: proof.id, state: "held" }),
      {
        ownerId: store.shardOwner("cashu", 0).id,
        id: proof.id,
        state: "spent",
      },
    ]);

    const { view } = await mountMigration();
    await vi.waitFor(() => expect(doneFlag()).toBe("1"));

    await vi.waitFor(() =>
      expect(legacy.update).toHaveBeenCalledWith(
        "cashuProof",
        { id: proof.id, state: "spent" },
        expect.objectContaining({ owner: appOwner }),
      ),
    );
    await view.unmount();
  });

  it("does not persist lane migration markers during a temporary memoryOnly session", async () => {
    legacy.memoryOnly = true;
    const { appOwner, store } = makeTestLinkyStore(1);
    legacy.store = Promise.resolve(store);
    legacy.tables.set("contact", [
      legacyRow(appOwner.id, { id: createId(), name: "Temp contact" }),
    ]);

    const { view } = await mountMigration();
    await vi.waitFor(() =>
      expect(
        Effect.runSync(store.rows("contacts", "contact")).map(
          (row) => row.name,
        ),
      ).toEqual(["Temp contact"]),
    );
    expect(doneFlag()).toBeNull();
    await view.unmount();
  });

  it("copies a lane row an older app version wrote after the account's last ingest, and records it once its shards reached a relay", async () => {
    const { appOwner, store } = await restoredStore(201);
    legacy.store = Promise.resolve(store);
    legacy.relay.held = true;
    const peerId = createId();
    legacy.tables.set("contact", [legacyRow(appOwner.id, { id: peerId })]);
    legacy.tables.set("nostrMessage", [
      legacyMessage(appOwner.id, peerId, "written by an old version"),
    ]);
    legacy.tables.set("legacyChanges", [{ changes: 202 }]);

    const { view } = await mountMigration();
    await vi.waitFor(() =>
      expect(shardMessages(store)).toEqual(["written by an old version"]),
    );
    await vi.waitFor(() =>
      expect(legacy.relay.requested).toContain(
        store.shardOwner("messages", 4).id,
      ),
    );
    expect(recordedChanges(store)).toBe(201);

    act(() => legacy.answerRelay());
    await vi.waitFor(() => expect(recordedChanges(store)).toBe(202));
    await view.unmount();
  });

  it("records the ingest only once every relay holds the shards", async () => {
    const { appOwner, store } = await restoredStore(201);
    legacy.store = Promise.resolve(store);
    legacy.relay.lagging = true;
    const peerId = createId();
    legacy.tables.set("contact", [legacyRow(appOwner.id, { id: peerId })]);
    legacy.tables.set("nostrMessage", [
      legacyMessage(appOwner.id, peerId, "written by an old version"),
    ]);
    legacy.tables.set("legacyChanges", [{ changes: 202 }]);

    const { view } = await mountMigration();
    await vi.waitFor(() =>
      expect(
        legacy.relay.completeAt.has(store.shardOwner("messages", 4).id),
      ).toBe(true),
    );
    expect(recordedChanges(store)).toBe(201);

    act(() => {
      legacy.relay.lagging = false;
      legacy.answerRelay();
    });
    await vi.waitFor(() => expect(recordedChanges(store)).toBe(202));
    await view.unmount();
  });

  it("records the ingest only once the lanes' own changes reached the relays", async () => {
    const { appOwner, store } = await restoredStore(201);
    legacy.store = Promise.resolve(store);
    const lane = makeTestLinkyStore(5).appOwner;
    legacy.seed = Promise.resolve("seed words");
    legacy.laneOwners = [lane];
    legacy.relay.heldOwners.add(lane.id);
    const peerId = createId();
    legacy.tables.set("contact", [legacyRow(appOwner.id, { id: peerId })]);
    legacy.tables.set("nostrMessage", [
      legacyMessage(lane.id, peerId, "only on this device"),
    ]);
    legacy.tables.set("legacyChanges", [{ changes: 202 }]);

    const { view } = await mountMigration();
    await vi.waitFor(() =>
      expect(shardMessages(store)).toEqual(["only on this device"]),
    );
    await vi.waitFor(() =>
      expect(
        legacy.relay.completeAt.has(store.shardOwner("messages", 4).id),
      ).toBe(true),
    );
    expect(recordedChanges(store)).toBe(201);

    act(() => {
      legacy.relay.heldOwners.delete(lane.id);
      legacy.answerRelay();
    });
    await vi.waitFor(() => expect(recordedChanges(store)).toBe(202));
    await view.unmount();
  });

  it("ingests a new lane row once the rest of the lanes arrive, when a partial sync first kept the count under the record", async () => {
    const { appOwner, store } = await restoredStore(3);
    legacy.store = Promise.resolve(store);
    const peerId = createId();
    const old = ["old 1", "old 2", "old 3"].map((content) =>
      legacyMessage(appOwner.id, peerId, content),
    );
    const late = legacyMessage(appOwner.id, peerId, "late");
    legacy.tables.set("contact", [legacyRow(appOwner.id, { id: peerId })]);
    legacy.tables.set("nostrMessage", [old[0], late]);
    legacy.tables.set("legacyChanges", [{ changes: 2 }]);

    const { view } = await mountMigration();
    await vi.waitFor(() => expect(doneFlag()).toBe("1"));
    expect(shardMessages(store)).toEqual([]);

    legacy.tables.set("nostrMessage", [...old, late]);
    legacy.tables.set("legacyChanges", [{ changes: 4 }]);
    for (const listener of legacy.queryListeners) listener();
    await vi.waitFor(() => expect(recordedChanges(store)).toBe(4));
    expect(
      shardMessages(store).filter((content) => content === "late"),
    ).toEqual(["late"]);

    const snapshotReads = legacy.loaded.filter((t) => t === "nostrMessage");
    for (const listener of legacy.queryListeners) listener();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(legacy.loaded.filter((t) => t === "nostrMessage")).toEqual(
      snapshotReads,
    );
    await view.unmount();
  });
});
