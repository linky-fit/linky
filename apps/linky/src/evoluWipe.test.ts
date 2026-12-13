import { appOwnerFromMnemonic } from "@linky-fit/linksync";
import * as LMig from "@linky-fit/linky-core/lib/migrations";
import { memoryKv, signedInSession } from "@linky-fit/linky-core/testing/index";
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
    (o: OpenOptions) => Promise<{ ok: true } | { ok: false; error: string }>
  >;
  opened: Array<OpenOptions>;
} = vi.hoisted(() => ({ deleteDatabase: vi.fn(), opened: [] }));
vi.mock("@linky-fit/linksync/evolu", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linksync/evolu")>()),
  openLinkyEvolu: async (_run: unknown, options: OpenOptions) => {
    fake.opened.push(options);
    return { deleteDatabase: () => fake.deleteDatabase(options) };
  },
}));
vi.mock("./platform/storage", () => ({ createEvoluRun: () => ({}) }));
import { finishPendingEvoluWipe } from "./evoluWipe";
const ownerOf = (m: string) => {
  const o = appOwnerFromMnemonic(m);
  if (o === null) throw new Error("not a mnemonic");
  return o;
};
const session = signedInSession({ appMnemonic: MNEMONIC });
const deletedOk = (o: OpenOptions) => {
  o.onDatabaseDeleted?.();
  return Promise.resolve({ ok: true } as const);
};
afterEach(() => {
  fake.deleteDatabase.mockReset();
  fake.opened.length = 0;
});
describe("finishPendingEvoluWipe", () => {
  it("drops a wipe from another account or signed-out state", async () => {
    const { kv } = memoryKv();
    LMig.writePendingEvoluWipe(kv, ownerOf(OTHER).id);
    expect(await finishPendingEvoluWipe(kv, session, [])).toBe("none");
    expect(kv.getItem(LMig.EVOLU_WIPE_PENDING_STORAGE_KEY)).toBeNull();
    LMig.writePendingEvoluWipe(kv, ownerOf(MNEMONIC).id);
    expect(await finishPendingEvoluWipe(kv, { _tag: "SignedOut" }, [])).toBe(
      "none",
    );
    expect(kv.getItem(LMig.EVOLU_WIPE_PENDING_STORAGE_KEY)).toBeNull();
    expect(fake.opened).toEqual([]);
  });
  it("deletes without syncing, sets hydration guard, and does not repeat after restart", async () => {
    const { kv, items } = memoryKv();
    LMig.writePendingEvoluWipe(kv, ownerOf(MNEMONIC).id);
    fake.deleteDatabase.mockImplementation(deletedOk);
    expect(
      await finishPendingEvoluWipe(kv, session, ["wss://evolu.example"]),
    ).toBe("restart");
    expect(fake.opened).toEqual([expect.objectContaining({ relayUrls: [] })]);
    expect(LMig.readPendingEvoluWipe(kv)).toBeNull();
    expect(
      [...items.keys()].some((k) =>
        k.startsWith("linky.shards.awaitingFirstHydration."),
      ),
    ).toBe(true);
    LMig.writePendingEvoluWipe(kv, ownerOf(MNEMONIC).id);
    fake.deleteDatabase.mockImplementation((o) => {
      o.onDatabaseDeleted?.();
      return new Promise<never>(() => {});
    });
    void finishPendingEvoluWipe(kv, session, []);
    await vi.waitFor(() =>
      expect(fake.deleteDatabase).toHaveBeenCalledTimes(2),
    );
    expect(await finishPendingEvoluWipe(kv, session, [])).toBe("none");
  });
  it("fails if storage keeps the pending wipe marker", async () => {
    const { kv } = memoryKv();
    LMig.writePendingEvoluWipe(kv, ownerOf(MNEMONIC).id);
    fake.deleteDatabase.mockImplementation(deletedOk);
    await expect(
      finishPendingEvoluWipe({ ...kv, removeItem: () => {} }, session, []),
    ).rejects.toThrow("Could not finish clearing the local database");
  });
});
