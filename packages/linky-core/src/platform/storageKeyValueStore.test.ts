import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  makeStorageKeyValueStore,
  type AcquireWalletWorkGuard,
  type SyncStorage,
} from "./storageKeyValueStore";

const run = Effect.runPromise;

const memoryStorage = () => {
  const items = new Map<string, string>();
  const storage: SyncStorage = {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    keys: () => [...items.keys()],
  };
  return { items, storage };
};

const noGuard: AcquireWalletWorkGuard = () => Promise.resolve(() => {});

const makeStore = (
  storage: SyncStorage = memoryStorage().storage,
  acquireGuard = noGuard,
) => makeStorageKeyValueStore({ storage, acquireGuard });

afterEach(() => {
  vi.useRealTimers();
});

describe("makeStorageKeyValueStore", () => {
  it("round-trips values under the wallet's storage keys", async () => {
    const { items, storage } = memoryStorage();
    const store = makeStore(storage);

    expect(await run(store.get("linkshu.counter"))).toBeNull();
    await run(store.set("linkshu.counter", "7"));
    expect(await run(store.get("linkshu.counter"))).toBe("7");
    expect(items.get("linky.linkshu.value.linkshu.counter")).toBe("7");

    await run(store.remove("linkshu.counter"));
    expect(await run(store.get("linkshu.counter"))).toBeNull();
    expect(items.size).toBe(0);
  });

  it("lists only this store's keys matching the prefix", async () => {
    const { items, storage } = memoryStorage();
    const store = makeStore(storage);
    await run(store.set("linkshu.counter.a", "1"));
    await run(store.set("linkshu.counter.b", "2"));
    await run(store.set("linkshu.cursor.a", "3"));
    items.set("linky.lang", "en");

    expect([...(await run(store.listKeys("linkshu.counter.")))].sort()).toEqual(
      ["linkshu.counter.a", "linkshu.counter.b"],
    );
    expect(await run(store.listKeys(""))).toHaveLength(3);
  });

  it("fails the write when the storage refuses it", async () => {
    const store = makeStore({
      ...memoryStorage().storage,
      setItem: () => {
        throw new Error("quota exceeded");
      },
    });

    await expect(run(store.set("linkshu.counter", "7"))).rejects.toThrow(
      "quota exceeded",
    );
  });
});

describe("storage leases", () => {
  it("keeps leases invisible to get and listKeys", async () => {
    const store = makeStore();
    const lease = await run(store.tryAcquireLease("linkshu.lock", 60_000));

    expect(lease).not.toBeNull();
    expect(await run(store.get("linkshu.lock"))).toBeNull();
    expect(await run(store.listKeys(""))).toHaveLength(0);
  });

  it("refuses a held key until its ttl passes", async () => {
    vi.useFakeTimers();
    const store = makeStore();

    const first = await run(store.tryAcquireLease("linkshu.lock", 1_000));
    expect(first).not.toBeNull();
    expect(await run(store.tryAcquireLease("linkshu.lock", 1_000))).toBeNull();

    await vi.advanceTimersByTimeAsync(1_001);
    const second = await run(store.tryAcquireLease("linkshu.lock", 1_000));
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
  });

  it("keeps a renewed lease past its first ttl", async () => {
    vi.useFakeTimers();
    const { storage } = memoryStorage();
    const [holder, other] = [makeStore(storage), makeStore(storage)];

    const lease = await run(holder.tryAcquireLease("linkshu.lock", 1_000));
    if (lease === null) throw new Error("lease not acquired");
    await vi.advanceTimersByTimeAsync(800);
    await run(holder.renewLease("linkshu.lock", lease, 1_000));
    await vi.advanceTimersByTimeAsync(800);

    expect(await run(other.tryAcquireLease("linkshu.lock", 1_000))).toBeNull();
  });

  it("survives a restart until its ttl passes", async () => {
    vi.useFakeTimers();
    const { storage } = memoryStorage();
    await run(makeStore(storage).tryAcquireLease("linkshu.lock", 1_000));

    const restarted = makeStore(storage);
    expect(
      await run(restarted.tryAcquireLease("linkshu.lock", 1_000)),
    ).toBeNull();
    await vi.advanceTimersByTimeAsync(1_001);
    expect(
      await run(restarted.tryAcquireLease("linkshu.lock", 1_000)),
    ).not.toBeNull();
  });

  it("releases only when the caller holds the live lease", async () => {
    const store = makeStore();
    const other = await run(store.tryAcquireLease("linkshu.other", 60_000));
    const held = await run(store.tryAcquireLease("linkshu.lock", 60_000));
    if (other === null || held === null) throw new Error("lease not acquired");

    await run(store.releaseLease("linkshu.lock", other));
    expect(await run(store.tryAcquireLease("linkshu.lock", 60_000))).toBeNull();

    await run(store.releaseLease("linkshu.lock", held));
    expect(
      await run(store.tryAcquireLease("linkshu.lock", 60_000)),
    ).not.toBeNull();
  });

  it("lets exactly one of two racing claims hold a key", async () => {
    const store = makeStore();
    for (let round = 0; round < 20; round += 1) {
      const key = `linkshu.lock.${round}`;
      const leases = await Promise.all([
        run(store.tryAcquireLease(key, 60_000)),
        run(store.tryAcquireLease(key, 60_000)),
      ]);
      expect(leases.filter((lease) => lease !== null)).toHaveLength(1);
    }
  });

  it("leases and values on the same key do not collide", async () => {
    const store = makeStore();
    await run(store.set("linkshu.lock", "value"));
    const lease = await run(store.tryAcquireLease("linkshu.lock", 60_000));

    expect(lease).not.toBeNull();
    expect(await run(store.get("linkshu.lock"))).toBe("value");
    await run(store.remove("linkshu.lock"));
    expect(await run(store.tryAcquireLease("linkshu.lock", 60_000))).toBeNull();
  });

  it("holds the wallet-work guard across a lease and refuses acquisition when the guard rejects", async () => {
    let activeGuards = 0;
    const store = makeStore(memoryStorage().storage, () => {
      activeGuards += 1;
      return Promise.resolve(() => {
        activeGuards -= 1;
      });
    });

    const lease = await run(store.tryAcquireLease("linkshu.lock", 60_000));
    expect(activeGuards).toBe(1);
    expect(await run(store.tryAcquireLease("linkshu.lock", 60_000))).toBeNull();
    expect(activeGuards).toBe(1);

    if (lease === null) throw new Error("lease not acquired");
    await run(store.releaseLease("linkshu.other", lease));
    expect(activeGuards).toBe(1);
    await run(store.releaseLease("linkshu.lock", lease));
    expect(activeGuards).toBe(0);

    const blocked = makeStore(memoryStorage().storage, () =>
      Promise.reject(new Error("wipe pending")),
    );
    expect(
      await run(blocked.tryAcquireLease("linkshu.lock", 60_000)),
    ).toBeNull();
  });
});
