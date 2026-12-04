import { beforeEach, describe, expect, it, vi } from "vitest";
import { encodeNsec } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  SecretsNotSaved,
  type SecretStore,
} from "@linky-fit/linky-core/platform/identitySecrets";
import { memoryKv } from "@linky-fit/linky-core/testing/appRegistry";
import { NOSTR_NSEC_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { switchStoredIdentity } from "../settings/identity/storedIdentitySwitch";
import { mirroringActiveNsec, mirrorPushNsec } from "./pushNsecMirror.web";

const mocks = vi.hoisted(() => ({
  setStoredPushNsec: vi.fn<(nsec: string) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  clearStoredPushNsec: vi.fn(() => Promise.resolve()),
}));
vi.mock("./pushNsecStorage.web", () => ({
  setStoredPushNsec: mocks.setStoredPushNsec,
  clearStoredPushNsec: mocks.clearStoredPushNsec,
}));

describe("mirrorPushNsec", () => {
  beforeEach(() => vi.clearAllMocks());

  it("mirrors a signed-in nsec and clears it once signed out", async () => {
    mirrorPushNsec({
      _tag: "SignedIn",
      degraded: false,
      secrets: {
        nsec: "nsec1",
        appMnemonic: null,
        cashuMnemonic: null,
        slip39Seed: null,
      },
    });
    mirrorPushNsec({ _tag: "SignedOut" });
    await vi.waitFor(() => {
      expect(mocks.setStoredPushNsec).toHaveBeenCalledWith("nsec1");
      expect(mocks.clearStoredPushNsec).toHaveBeenCalledTimes(1);
    });
  });

  it("leaves the mirror alone when the secrets could not be read", async () => {
    mirrorPushNsec({ _tag: "SecretsUnavailable", cause: "bridge down" });
    await Promise.resolve();
    expect(mocks.setStoredPushNsec).not.toHaveBeenCalled();
    expect(mocks.clearStoredPushNsec).not.toHaveBeenCalled();
  });
});

describe("mirroringActiveNsec", () => {
  const order: string[] = [];
  const mirrored: string[] = [];
  /** An in-memory secret store; `dropNsec` loses nsec writes silently, as a full localStorage does. */
  const memoryStore = (
    initial: Record<string, string> = {},
    { dropNsec = false } = {},
  ) => {
    const items = new Map(Object.entries(initial));
    const store: SecretStore = {
      read: async (key) => items.get(key) ?? null,
      writeSet: async (entries) => {
        order.push(`write ${Object.keys(entries).join(",")}`);
        for (const [key, value] of Object.entries(entries))
          if (!(dropNsec && key === NOSTR_NSEC_STORAGE_KEY))
            items.set(key, value);
      },
      remove: async (key) => {
        order.push(`remove ${key}`);
        items.delete(key);
      },
    };
    return { items, store };
  };
  beforeEach(() => {
    vi.clearAllMocks();
    order.length = 0;
    mirrored.length = 0;
    mocks.clearStoredPushNsec.mockImplementation(async () => {
      order.push("revoke");
    });
    mocks.setStoredPushNsec.mockImplementation(async (nsec: string) => {
      order.push("mirror");
      mirrored.push(nsec);
    });
  });

  it("takes the worker's copy away before the active nsec changes, and hands it the new one after", async () => {
    await mirroringActiveNsec(memoryStore().store).writeSet({
      [NOSTR_NSEC_STORAGE_KEY]: "nsec1next",
    });
    expect(order).toEqual([
      "revoke",
      `write ${NOSTR_NSEC_STORAGE_KEY}`,
      "mirror",
    ]);
    expect(mirrored).toEqual(["nsec1next"]);
  });

  it("takes the worker's copy away before the active nsec goes", async () => {
    await mirroringActiveNsec(memoryStore().store).remove(
      NOSTR_NSEC_STORAGE_KEY,
    );
    expect(order).toEqual(["revoke", `remove ${NOSTR_NSEC_STORAGE_KEY}`]);
  });

  it("leaves the copy alone for the other secrets", async () => {
    const mirroredStore = mirroringActiveNsec(memoryStore().store);
    await mirroredStore.writeSet({ "linky.cashu_bip85_mnemonic": "words" });
    await mirroredStore.remove("linky.cashu_bip85_mnemonic");
    expect(order).toEqual([
      "write linky.cashu_bip85_mnemonic",
      "remove linky.cashu_bip85_mnemonic",
    ]);
  });

  it("changes nothing when the copy cannot be removed", async () => {
    mocks.clearStoredPushNsec.mockRejectedValue(new Error("blocked"));
    const { items, store } = memoryStore({
      [NOSTR_NSEC_STORAGE_KEY]: "nsec1kept",
    });
    const mirroredStore = mirroringActiveNsec(store);
    await expect(
      mirroredStore.writeSet({ [NOSTR_NSEC_STORAGE_KEY]: "nsec1next" }),
    ).rejects.toThrow("blocked");
    await expect(mirroredStore.remove(NOSTR_NSEC_STORAGE_KEY)).rejects.toThrow(
      "blocked",
    );
    expect(items.get(NOSTR_NSEC_STORAGE_KEY)).toBe("nsec1kept");
    expect(order).toEqual([]);
  });

  it("changes nothing while the removal has not committed", async () => {
    mocks.clearStoredPushNsec.mockReturnValue(new Promise<void>(() => {}));
    const { items, store } = memoryStore({
      [NOSTR_NSEC_STORAGE_KEY]: "nsec1kept",
    });
    const mirroredStore = mirroringActiveNsec(store);
    void mirroredStore.writeSet({ [NOSTR_NSEC_STORAGE_KEY]: "nsec1next" });
    void mirroredStore.remove(NOSTR_NSEC_STORAGE_KEY);
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    expect(items.get(NOSTR_NSEC_STORAGE_KEY)).toBe("nsec1kept");
    expect(order).toEqual([]);
  });

  it("leaves the worker the identity a refused switch kept", async () => {
    const kept = encodeNsec(makeIdentity().secretKey);
    const { items, store } = memoryStore(
      { [NOSTR_NSEC_STORAGE_KEY]: kept },
      { dropNsec: true },
    );
    await expect(
      switchStoredIdentity(
        mirroringActiveNsec(store),
        memoryKv().kv,
        {
          nsec: encodeNsec(makeIdentity().secretKey),
          source: "custom",
          switchedAtSec: 1_700_000_000,
          attach: null,
        },
        async () => true,
      ),
    ).rejects.toBeInstanceOf(SecretsNotSaved);
    expect(items.get(NOSTR_NSEC_STORAGE_KEY)).toBe(kept);
    expect(mirrored.at(-1)).toBe(kept);
  });
});
