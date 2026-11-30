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

const fake: {
  deleteDatabase: Mock<
    () => Promise<{ ok: true } | { ok: false; error: string }>
  >;
  opened: Array<{ relayUrls: ReadonlyArray<string> }>;
} = vi.hoisted(() => ({ deleteDatabase: vi.fn(), opened: [] }));

vi.mock("@linky-fit/linksync/evolu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linksync/evolu")>()),
  openLinkyEvolu: async (
    _run: unknown,
    options: { relayUrls: ReadonlyArray<string> },
  ) => {
    fake.opened.push(options);
    return { deleteDatabase: fake.deleteDatabase };
  },
}));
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
    fake.deleteDatabase.mockResolvedValue({ ok: true });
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
