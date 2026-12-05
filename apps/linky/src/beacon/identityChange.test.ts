import { BEACON_KEYS_STORAGE_KEY } from "@linky-fit/linky-core/lib/beaconKeys";
import { memoryKv } from "@linky-fit/linky-core/testing/appRegistry";
import { beforeEach, describe, expect, it, vi } from "vitest";

const beacon = vi.hoisted(() => ({
  steps: new Array<string>(),
  confirm: (): Promise<boolean> => Promise.resolve(true),
}));

vi.mock("./beaconStore", () => ({
  beaconStore: {
    stopBeaconForIdentityChange: () => beacon.steps.push("storeStop"),
  },
  stopNativeBeaconConfirmed: () => {
    beacon.steps.push("nativeStop");
    return beacon.confirm();
  },
}));

const {
  forgetOtherIdentitysBeaconKeys,
  isIdentityChanging,
  stopBeaconBeforeIdentityChange,
  subscribeIdentityChanging,
} = await import("./identityChange");

const cache = (owner: string) => JSON.stringify({ owner, keys: {} });

beforeEach(() => {
  beacon.steps.length = 0;
  beacon.confirm = () => Promise.resolve(true);
});

describe("stopBeaconBeforeIdentityChange", () => {
  it("stops the key table, then waits for native, then forgets the cached keys", async () => {
    const { items, kv } = memoryKv({ [BEACON_KEYS_STORAGE_KEY]: cache("old") });
    const notified = vi.fn();
    subscribeIdentityChanging(notified);
    const release: Array<(stopped: boolean) => void> = [];
    beacon.confirm = () => new Promise((resolve) => release.push(resolve));

    const stopping = stopBeaconBeforeIdentityChange(kv);
    expect(isIdentityChanging()).toBe(true);
    expect(notified).toHaveBeenCalled();
    expect(beacon.steps).toEqual(["storeStop", "nativeStop"]);
    expect(items.has(BEACON_KEYS_STORAGE_KEY)).toBe(true);

    release.forEach((resolve) => resolve(true));
    expect(await stopping).toBe(true);
    expect(items.has(BEACON_KEYS_STORAGE_KEY)).toBe(false);
  });

  it("answers false and keeps the keys when native does not confirm in time", async () => {
    const { items, kv } = memoryKv({ [BEACON_KEYS_STORAGE_KEY]: cache("old") });
    beacon.confirm = () => Promise.resolve(false);

    expect(await stopBeaconBeforeIdentityChange(kv)).toBe(false);
    expect(items.has(BEACON_KEYS_STORAGE_KEY)).toBe(true);
  });
});

describe("forgetOtherIdentitysBeaconKeys", () => {
  it("drops another identity's cache, keeps the session's own and forgets any at a signed-out start", () => {
    const { items, kv } = memoryKv({ [BEACON_KEYS_STORAGE_KEY]: cache("old") });
    forgetOtherIdentitysBeaconKeys(kv, "new");
    expect(items.has(BEACON_KEYS_STORAGE_KEY)).toBe(false);

    items.set(BEACON_KEYS_STORAGE_KEY, cache("new"));
    forgetOtherIdentitysBeaconKeys(kv, "new");
    expect(items.has(BEACON_KEYS_STORAGE_KEY)).toBe(true);

    forgetOtherIdentitysBeaconKeys(kv, null);
    expect(items.has(BEACON_KEYS_STORAGE_KEY)).toBe(false);
  });
});
