import { KeyValueStore } from "@linky-fit/linkshu";
import * as Lsync from "@linky-fit/linksync";
import { LANE_MIGRATION_DONE_STORAGE_KEY } from "@linky-fit/linky-core/lib/migrations";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/index";
import { Effect, Layer } from "effect";
import { act, Suspense, use } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import {
  browserLeaseLocks,
  localStorageKv,
  makeLocalStorageKeyValueStore,
} from "../platform/browserStorage.web";
import { acquireWalletWorkGuard } from "../platform/browserBoot.web";
const localStorageKeyValueStore = Layer.sync(KeyValueStore, () =>
  makeLocalStorageKeyValueStore(browserLeaseLocks(), acquireWalletWorkGuard),
);
const legacy = vi.hoisted(() => ({
  store: Promise.resolve<Lsync.LinkyStore | null>(null),
  tables: new Map<string, ReadonlyArray<Readonly<Record<string, unknown>>>>(),
  loaded: new Array<string>(),
  memoryOnly: false,
  seed: Promise.resolve<string | null>(null),
  readStoredSlip39Seed: vi.fn(),
  useOwner: vi.fn(),
  laneOwners: new Array<unknown>(),
  queryListeners: new Set<() => void>(),
  subscribeQuery: vi.fn(() => (l: () => void) => {
    legacy.queryListeners.add(l);
    return () => legacy.queryListeners.delete(l);
  }),
  relay: {
    held: false,
    heldOwners: new Set<string>(),
    lagging: false,
    requested: new Set<string>(),
    completeAt: new Map<string, number>(),
    listeners: new Set<() => void>(),
  },
  answerRelay: () => {
    for (const id of legacy.relay.requested) {
      if (legacy.relay.heldOwners.has(id)) continue;
      legacy.relay.completeAt.set(id, Date.now() + 1);
      legacy.relay.requested.delete(id);
    }
    for (const l of legacy.relay.listeners) l();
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
    subscribe: (l: () => void) => {
      legacy.relay.listeners.add(l);
      return () => legacy.relay.listeners.delete(l);
    },
  },
  update: vi.fn(
    (
      _t: string,
      _r: unknown,
      opts?: { owner?: unknown; onSuccess?: () => void },
    ) => {
      opts?.onSuccess?.();
      return { ok: true };
    },
  ),
  reportAppLog: vi.fn(),
  reportInspectorRows: vi.fn(),
  evolu: {
    name: "linky-test",
    requestSync: (id: string) => {
      legacy.relay.requested.add(id);
      if (!legacy.relay.held) legacy.answerRelay();
    },
    loadQuery: (table: string) => {
      legacy.loaded.push(table);
      return Promise.resolve(legacy.tables.get(table) ?? []);
    },
    subscribeQuery: () => legacy.subscribeQuery(),
    useOwner: (o: unknown) => legacy.useOwner(o),
    update: (...args: Parameters<typeof legacy.update>) =>
      legacy.update(...args),
  },
}));
vi.mock("@linky-fit/linky-core/state/session", async (orig) => {
  const { Atom } = await import("effect/reactivity");
  return {
    ...(await orig<typeof import("@linky-fit/linky-core/state/session")>()),
    evoluAtom: Atom.make(() => ({
      get evolu() {
        return legacy.evolu;
      },
      get run() {
        return { deps: { syncState: legacy.syncState } };
      },
      hasEvoluRelay: true,
      get memoryOnly() {
        return legacy.memoryOnly;
      },
    })),
  };
});
vi.mock("@linky-fit/linky-core/lib/migrations", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linky-core/lib/migrations")>()),
  deriveLegacyLaneOwners: () => Promise.resolve(legacy.laneOwners),
  loadLegacyRows: (_: unknown, table: string) => legacy.evolu.loadQuery(table),
  cashuOperationsAllQuery: "cashuOperation",
  cashuProofsAllQuery: "cashuProof",
  cashuTokensAllQuery: "cashuToken",
  contactsAllQuery: "contact",
  createLegacyChangeCountQuery: () => "legacyChanges",
  createLegacyUnspentProofCopiesQuery: () => "legacyUnspentProofCopies",
  nostrIdentitiesAllQuery: "nostrIdentity",
  nostrMessagesAllQuery: "nostrMessage",
  nostrReactionsAllQuery: "nostrReaction",
  ownerMetaAllQuery: "ownerMeta",
  transactionsAllQuery: "transaction",
}));
vi.mock("@linky-fit/linky-core/react/misc", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linky-core/react/misc")>()),
  useLinkyStore: () => use(legacy.store),
}));
vi.mock("@linky-fit/linky-core/inspector", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linky-core/inspector")>()),
  reportAppLog: legacy.reportAppLog,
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
const legacyMsg = (ownerId: string, contactId: string, content: string) =>
  legacyRow(ownerId, {
    id: Lsync.createId(),
    contactId,
    direction: "in",
    content,
    wrapId: `wrap-${content}`,
    createdAtSec: 1_700_000_000,
  });
const doneFlag = () => localStorage.getItem(LANE_MIGRATION_DONE_STORAGE_KEY);
const recordedChanges = (s: Lsync.LinkyStore) =>
  Effect.runSync(Lsync.makeSettingsRepository(s).get("legacyLaneChanges"));
const shardMessages = (s: Lsync.LinkyStore) =>
  Effect.runSync(s.rows("messages", "message")).map((r) => r.content);
const mountMigration = async () => {
  const { useLaneToShardMigration } =
    await import("@linky-fit/linky-core/react/settings");
  const Probe = () => {
    useLaneToShardMigration({
      keyValueStore: localStorageKeyValueStore,
      kv: localStorageKv,
      readSlip39Seed: () => legacy.readStoredSlip39Seed(),
    });
    return null;
  };
  const view = await renderIntoDocument(
    <Suspense fallback={null}>
      <Probe />
    </Suspense>,
  );
  await act(async () => {});
  return view;
};
const restoredStore = async (recorded: number) => {
  const restored = makeTestLinkyStore(1);
  for (let i = 0; i < 4; i++)
    await Effect.runPromise(restored.store.rotate("messages"));
  await Effect.runPromise(
    Lsync.makeSettingsRepository(restored.store).set(
      "legacyLaneChanges",
      recorded,
    ),
  );
  return restored;
};
beforeEach(() => {
  vi.resetModules();
  legacy.tables.clear();
  legacy.loaded = [];
  legacy.memoryOnly = false;
  legacy.seed = Promise.resolve(null);
  legacy.readStoredSlip39Seed.mockReset().mockImplementation(() => legacy.seed);
  legacy.useOwner.mockClear();
  legacy.laneOwners = [];
  legacy.queryListeners.clear();
  legacy.subscribeQuery.mockClear();
  Object.assign(legacy.relay, { held: false, lagging: false });
  legacy.relay.heldOwners.clear();
  legacy.relay.requested.clear();
  legacy.relay.completeAt.clear();
  legacy.relay.listeners.clear();
  legacy.update.mockClear().mockImplementation((_t, _r, o) => {
    o?.onSuccess?.();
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
  it("holds done marker and shard copy until relay syncs, and skips markers in memoryOnly", async () => {
    const { appOwner, db, store } = makeTestLinkyStore(1, { holdSync: true });
    legacy.store = Promise.resolve(store);
    legacy.tables.set("contact", [
      legacyRow(appOwner.id, { id: Lsync.createId(), name: "Held" }),
    ]);
    const view = await mountMigration();
    expect(doneFlag()).toBeNull();
    expect(Effect.runSync(store.rows("contacts", "contact"))).toEqual([]);
    await act(async () => {
      for (const o of Effect.runSync(store.syncOwners())) db.finishSync(o.id);
    });
    await vi.waitFor(() => expect(doneFlag()).toBe("1"));
    expect(
      Effect.runSync(store.rows("contacts", "contact")).map((r) => r.name),
    ).toEqual(["Held"]);
    await view.unmount();
    localStorage.clear();
    vi.resetModules();
    legacy.memoryOnly = true;
    const tmp = makeTestLinkyStore(2);
    legacy.store = Promise.resolve(tmp.store);
    legacy.tables.set("contact", [
      legacyRow(tmp.appOwner.id, { id: Lsync.createId(), name: "Temp" }),
    ]);
    const view2 = await mountMigration();
    await vi.waitFor(() =>
      expect(
        Effect.runSync(tmp.store.rows("contacts", "contact")).map(
          (r) => r.name,
        ),
      ).toEqual(["Temp"]),
    );
    expect(doneFlag()).toBeNull();
    await view2.unmount();
  });
  it("mirrors spent shard proofs onto legacy proofs and reports it", async () => {
    const { appOwner, store } = makeTestLinkyStore(1);
    legacy.store = Promise.resolve(store);
    const id = Lsync.createId<"CashuProof">();
    legacy.tables.set("legacyUnspentProofCopies", [
      legacyRow(appOwner.id, { id, state: "held" }),
      { ownerId: store.shardOwner("cashu", 0).id, id, state: "spent" },
    ]);
    const view = await mountMigration();
    await vi.waitFor(() =>
      expect(legacy.update).toHaveBeenCalledWith(
        "cashuProof",
        { id, state: "spent" },
        expect.objectContaining({ owner: appOwner }),
      ),
    );
    expect(legacy.reportInspectorRows).toHaveBeenCalledWith([
      expect.objectContaining({
        tag: "LaneSpentProofsMirrored",
        summary: "Marked 1 legacy proofs spent",
      }),
    ]);
    await view.unmount();
  });
  it.each(["held", "lagging", "laneHeld"] as const)(
    "records grace-period ingest only after all relays and lanes sync (%s)",
    async (mode) => {
      const { appOwner, store } = await restoredStore(201);
      legacy.store = Promise.resolve(store);
      const lane = makeTestLinkyStore(5).appOwner;
      if (mode === "held") legacy.relay.held = true;
      if (mode === "lagging") legacy.relay.lagging = true;
      if (mode === "laneHeld") {
        legacy.seed = Promise.resolve("seed words");
        legacy.laneOwners = [lane];
        legacy.relay.heldOwners.add(lane.id);
      }
      const peerId = Lsync.createId();
      legacy.tables.set("contact", [legacyRow(appOwner.id, { id: peerId })]);
      legacy.tables.set("nostrMessage", [
        legacyMsg(
          mode === "laneHeld" ? lane.id : appOwner.id,
          peerId,
          "old version",
        ),
      ]);
      legacy.tables.set("legacyChanges", [{ changes: 202 }]);
      const view = await mountMigration();
      await vi.waitFor(() =>
        expect(shardMessages(store)).toEqual(["old version"]),
      );
      await vi.waitFor(() =>
        expect(
          mode === "held"
            ? legacy.relay.requested.has(store.shardOwner("messages", 4).id)
            : legacy.relay.completeAt.has(store.shardOwner("messages", 4).id),
        ).toBe(true),
      );
      expect(recordedChanges(store)).toBe(201);
      act(() => {
        legacy.relay.lagging = false;
        legacy.relay.heldOwners.delete(lane.id);
        legacy.answerRelay();
      });
      await vi.waitFor(() => expect(recordedChanges(store)).toBe(202));
      await view.unmount();
    },
  );
  it("ingests late lane rows once partial sync catches up without re-reading unchanged snapshots", async () => {
    const { appOwner, store } = await restoredStore(3);
    legacy.store = Promise.resolve(store);
    const peerId = Lsync.createId();
    const old = ["old 1", "old 2", "old 3"].map((c) =>
      legacyMsg(appOwner.id, peerId, c),
    );
    const late = legacyMsg(appOwner.id, peerId, "late");
    legacy.tables.set("contact", [legacyRow(appOwner.id, { id: peerId })]);
    legacy.tables.set("nostrMessage", [old[0], late]);
    legacy.tables.set("legacyChanges", [{ changes: 2 }]);
    const view = await mountMigration();
    await vi.waitFor(() => expect(doneFlag()).toBe("1"));
    expect(shardMessages(store)).toEqual([]);
    legacy.tables.set("nostrMessage", [...old, late]);
    legacy.tables.set("legacyChanges", [{ changes: 4 }]);
    for (const l of legacy.queryListeners) l();
    await vi.waitFor(() => expect(recordedChanges(store)).toBe(4));
    expect(shardMessages(store).filter((c) => c === "late")).toEqual(["late"]);
    const reads = legacy.loaded.filter((t) => t === "nostrMessage");
    for (const l of legacy.queryListeners) l();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(legacy.loaded.filter((t) => t === "nostrMessage")).toEqual(reads);
    await view.unmount();
  });
});
