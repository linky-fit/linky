import { appOwnerFromMnemonic } from "@linky-fit/linksync";
import {
  EVOLU_WIPE_PENDING_STORAGE_KEY,
  readPendingEvoluWipe,
  writePendingEvoluWipe,
} from "@linky-fit/linky-core/lib/evoluWipe";
import {
  memoryKv,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";

const MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const OTHER =
  "legal winner thank year wave sausage worth useful legal winner thank yellow";

interface OpenOptions {
  readonly relayUrls: ReadonlyArray<string>;
  readonly onDatabaseDeleted?: () => void;
}

const fake: {
  deleteDatabase: Mock<
    (
      options: OpenOptions,
    ) => Promise<{ ok: true } | { ok: false; error: string }>
  >;
  opened: Array<OpenOptions>;
} = vi.hoisted(() => ({ deleteDatabase: vi.fn(), opened: [] }));

vi.mock("@linky-fit/linksync/evolu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linksync/evolu")>()),
  openLinkyEvolu: async (_run: unknown, options: OpenOptions) => {
    fake.opened.push(options);
    return { deleteDatabase: () => fake.deleteDatabase(options) };
  },
}));

/** Evolu's deletion as it ends: its callback, or its own reload without one, and the call resolves after. */
const deletedThen = (reloaded: () => void) => (options: OpenOptions) => {
  if (options.onDatabaseDeleted) options.onDatabaseDeleted();
  else reloaded();
  return Promise.resolve({ ok: true } as const);
};

/** The same deletion, with the reload ending the JS context before the call resolves. */
const deletedAndKilled = (options: OpenOptions) => {
  options.onDatabaseDeleted?.();
  return new Promise<never>(() => {});
};
vi.mock("./platform/evoluRun", () => ({ createEvoluRun: () => ({}) }));

import { finishPendingEvoluWipe } from "./evoluWipe";

const ownerOf = (mnemonic: string) => {
  const owner = appOwnerFromMnemonic(mnemonic);
  if (owner === null) throw new Error("not a mnemonic");
  return owner;
};

const session = signedInSession({ appMnemonic: MNEMONIC });

afterEach(() => {
  fake.deleteDatabase.mockReset();
  fake.opened.length = 0;
});

describe("finishPendingEvoluWipe", () => {
  it("does nothing without a pending clear", async () => {
    const { kv } = memoryKv();
    expect(await finishPendingEvoluWipe(kv, session, [])).toBe("none");
    expect(fake.opened).toEqual([]);
  });

  it("drops a clear another account or a signed-out device left", async () => {
    const { kv } = memoryKv();
    writePendingEvoluWipe(kv, ownerOf(OTHER).id);
    expect(await finishPendingEvoluWipe(kv, session, [])).toBe("none");
    expect(kv.getItem(EVOLU_WIPE_PENDING_STORAGE_KEY)).toBeNull();

    writePendingEvoluWipe(kv, ownerOf(MNEMONIC).id);
    expect(await finishPendingEvoluWipe(kv, { _tag: "SignedOut" }, [])).toBe(
      "none",
    );
    expect(kv.getItem(EVOLU_WIPE_PENDING_STORAGE_KEY)).toBeNull();
    expect(fake.opened).toEqual([]);
  });

  it("deletes the account's database without syncing it, holding writes until a relay brings the data back", async () => {
    const { kv, items } = memoryKv();
    writePendingEvoluWipe(kv, ownerOf(MNEMONIC).id);
    fake.deleteDatabase.mockImplementation(deletedThen(() => {}));
    expect(
      await finishPendingEvoluWipe(kv, session, ["wss://evolu.example"]),
    ).toBe("restart");
    expect(fake.opened).toEqual([expect.objectContaining({ relayUrls: [] })]);
    expect(fake.deleteDatabase).toHaveBeenCalled();
    expect(readPendingEvoluWipe(kv)).toBeNull();
    expect(
      [...items.keys()].some((key) =>
        key.startsWith("linky.shards.awaitingFirstHydration."),
      ),
    ).toBe(true);
  });

  it("restarts once, and only from its caller, with the clear already done", async () => {
    const { kv } = memoryKv();
    writePendingEvoluWipe(kv, ownerOf(MNEMONIC).id);
    const evoluReload = vi.fn();
    fake.deleteDatabase.mockImplementation(deletedThen(evoluReload));
    expect(await finishPendingEvoluWipe(kv, session, [])).toBe("restart");
    expect(evoluReload).not.toHaveBeenCalled();
    expect(readPendingEvoluWipe(kv)).toBeNull();
  });

  it("does not clear the database again on the start after a restart that ended the deletion's call", async () => {
    const { kv } = memoryKv();
    writePendingEvoluWipe(kv, ownerOf(MNEMONIC).id);
    fake.deleteDatabase.mockImplementation(deletedAndKilled);
    void finishPendingEvoluWipe(kv, session, []);
    await vi.waitFor(() => expect(fake.deleteDatabase).toHaveBeenCalled());

    fake.deleteDatabase.mockImplementation(deletedThen(() => {}));
    expect(await finishPendingEvoluWipe(kv, session, [])).toBe("none");
    expect(fake.opened).toHaveLength(1);
  });

  it("fails instead of restarting into a second clear when the storage keeps the pending clear", async () => {
    const { kv } = memoryKv();
    writePendingEvoluWipe(kv, ownerOf(MNEMONIC).id);
    fake.deleteDatabase.mockImplementation(deletedThen(() => {}));
    await expect(
      finishPendingEvoluWipe({ ...kv, removeItem: () => {} }, session, []),
    ).rejects.toThrow("Could not finish clearing the local database");
  });

  it("keeps the clear pending when the database is not deleted", async () => {
    const { kv } = memoryKv();
    writePendingEvoluWipe(kv, ownerOf(MNEMONIC).id);
    fake.deleteDatabase.mockResolvedValue({ ok: false, error: "held" });
    await expect(finishPendingEvoluWipe(kv, session, [])).rejects.toThrow(
      "Could not clear the local database",
    );
    expect(readPendingEvoluWipe(kv)).not.toBeNull();
  });
});
