import { createId, type LinkyStore } from "@linky-fit/linksync";
import { Effect, Layer } from "effect";
import { act, Suspense, use } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import {
  LANE_MIGRATION_DONE_STORAGE_KEY,
  LANE_MIGRATION_RELEASED_AT_MS,
} from "@linky-fit/linky-core/lib/laneToShardMigration";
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
  subscribeQuery: vi.fn(() => () => () => {}),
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
    hasEvoluRelay: true,
    memoryOnly: legacy.memoryOnly,
  }),
}));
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

beforeEach(() => {
  vi.resetModules();
  legacy.tables.clear();
  legacy.loaded = [];
  legacy.memoryOnly = false;
  legacy.seed = Promise.resolve(null);
  legacy.readStoredSlip39Seed.mockReset();
  legacy.readStoredSlip39Seed.mockImplementation(() => legacy.seed);
  legacy.useOwner.mockClear();
  legacy.subscribeQuery.mockClear();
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

  it("marks a legacy proof spent once its shard copy is spent, and reports it", async () => {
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
    expect(legacy.reportInspectorRows).toHaveBeenCalledWith([
      expect.objectContaining({
        tag: "LaneSpentProofsMirrored",
        summary: "Marked 1 legacy proofs spent",
      }),
    ]);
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

  it("skips a later boot's ingest while the lanes' change count stands still", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(LANE_MIGRATION_RELEASED_AT_MS);
    const { appOwner, store } = makeTestLinkyStore(1);
    legacy.store = Promise.resolve(store);
    legacy.tables.set("contact", [
      legacyRow(appOwner.id, { id: createId(), name: "Lane contact" }),
    ]);
    legacy.tables.set("legacyChanges", [{ changes: 3 }]);
    const boot = async () => {
      vi.resetModules();
      legacy.loaded = [];
      const { view } = await mountMigration();
      await vi.waitFor(() =>
        expect(legacy.reportInspectorRows).toHaveBeenCalledWith([
          expect.objectContaining({
            tag: expect.stringMatching(
              /^(LaneMigrationDone|LaneGracePeriod(Reingested|Unchanged))$/,
            ),
          }),
        ]),
      );
      await view.unmount();
      const tags = legacy.reportInspectorRows.mock.calls.map(
        ([rows]) => rows[0].tag,
      );
      legacy.reportInspectorRows.mockClear();
      return { tags, readContacts: legacy.loaded.includes("contact") };
    };

    expect(await boot()).toMatchObject({ readContacts: true });
    expect(await boot()).toMatchObject({
      tags: expect.arrayContaining(["LaneGracePeriodUnchanged"]),
      readContacts: false,
    });
    legacy.tables.set("legacyChanges", [{ changes: 4 }]);
    expect(await boot()).toMatchObject({
      tags: expect.arrayContaining(["LaneGracePeriodReingested"]),
      readContacts: true,
    });
  });
});
