// @vitest-environment jsdom
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeLocalStorageKeyValueStore } from "./linkshuStore.web";
import type { LeaseLocks } from "./linkshuStore.web";

const run = Effect.runPromise;

const noGuard = () => Promise.resolve(() => {});

/** Web Locks shared by every store built on them, like the tabs of one origin. */
const fakeWebLocks = (): LeaseLocks => {
  const held = new Set<string>();
  return {
    request: async (name, _options, callback) => {
      // Browsers grant asynchronously, so racing requests interleave here.
      await Promise.resolve();
      if (held.has(name)) return callback(null);
      held.add(name);
      try {
        await callback({ name, mode: "exclusive" });
      } finally {
        held.delete(name);
      }
    },
  };
};

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe.each([
  ["Web Locks", fakeWebLocks],
  ["the localStorage fallback", () => null],
])("leases over %s", (_name, makeLocks) => {
  it("keeps a renewed lease from another tab past its first ttl", async () => {
    vi.useFakeTimers();
    const locks = makeLocks();
    const [holder, other] = [
      makeLocalStorageKeyValueStore(locks, noGuard),
      makeLocalStorageKeyValueStore(locks, noGuard),
    ];

    const lease = await run(holder.tryAcquireLease("linkshu.lock", 1_000));
    if (lease === null) throw new Error("lease not acquired");
    await vi.advanceTimersByTimeAsync(800);
    await run(holder.renewLease("linkshu.lock", lease, 1_000));
    await vi.advanceTimersByTimeAsync(800);

    expect(await run(other.tryAcquireLease("linkshu.lock", 1_000))).toBeNull();
  });

  it("releases only when the caller holds the live lease", async () => {
    const store = makeLocalStorageKeyValueStore(makeLocks(), noGuard);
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

  it("leases and values on the same key do not collide", async () => {
    const store = makeLocalStorageKeyValueStore(makeLocks(), noGuard);
    await run(store.set("linkshu.lock", "value"));
    const lease = await run(store.tryAcquireLease("linkshu.lock", 60_000));

    expect(lease).not.toBeNull();
    expect(await run(store.get("linkshu.lock"))).toBe("value");

    await run(store.remove("linkshu.lock"));
    expect(await run(store.tryAcquireLease("linkshu.lock", 60_000))).toBeNull();
  });
});

describe("leases over Web Locks", () => {
  it("reports the key as held when the browser refuses the request", async () => {
    const store = makeLocalStorageKeyValueStore(
      {
        request: () =>
          Promise.reject(
            new DOMException("not fully active", "InvalidStateError"),
          ),
      },
      noGuard,
    );

    expect(await run(store.tryAcquireLease("linkshu.lock", 60_000))).toBeNull();
  });
});

describe("leases across tabs", () => {
  it("lets exactly one of two tabs racing for a key hold it", async () => {
    const locks = fakeWebLocks();
    const tabs = [
      makeLocalStorageKeyValueStore(locks, noGuard),
      makeLocalStorageKeyValueStore(locks, noGuard),
    ];

    for (let round = 0; round < 20; round += 1) {
      const key = `linkshu.lock.${round}`;
      const leases = await Promise.all(
        tabs.map((tab) => run(tab.tryAcquireLease(key, 60_000))),
      );
      expect(leases.filter((lease) => lease !== null)).toHaveLength(1);
    }
  });

  it("holds the wallet-work guard across a lease and refuses acquisition when the guard rejects", async () => {
    let activeGuards = 0;
    const store = makeLocalStorageKeyValueStore(fakeWebLocks(), async () => {
      activeGuards += 1;
      return () => {
        activeGuards -= 1;
      };
    });

    const lease = await run(store.tryAcquireLease("linkshu.lock", 60_000));
    expect(lease).not.toBeNull();
    expect(activeGuards).toBe(1);

    // Contended lease immediately releases its temporary guard.
    expect(await run(store.tryAcquireLease("linkshu.lock", 60_000))).toBeNull();
    expect(activeGuards).toBe(1);

    if (lease === null) throw new Error("lease not acquired");
    // Wrong key does not release the guard.
    await run(store.releaseLease("linkshu.other", lease));
    expect(activeGuards).toBe(1);

    await run(store.releaseLease("linkshu.lock", lease));
    expect(activeGuards).toBe(0);

    const blocked = makeLocalStorageKeyValueStore(fakeWebLocks(), () =>
      Promise.reject(new Error("wipe pending")),
    );
    expect(
      await run(blocked.tryAcquireLease("linkshu.lock", 60_000)),
    ).toBeNull();
  });
});
