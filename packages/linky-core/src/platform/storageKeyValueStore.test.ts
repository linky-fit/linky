import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Plat from "../platform";
import { memoryKv } from "../testing/index";
const run = Effect.runPromise;
const noGuard: Plat.AcquireWalletWorkGuard = () => Promise.resolve(() => {});
const mk = (
  storage: Plat.SyncStorage = memoryKv().kv,
  acquireGuard = noGuard,
) => Plat.makeStorageKeyValueStore({ storage, acquireGuard });
const acq = (s: ReturnType<typeof mk>, k = "linkshu.lock", ttl = 60_000) =>
  run(s.tryAcquireLease(k, ttl));
afterEach(() => vi.useRealTimers());
describe("makeStorageKeyValueStore", () => {
  it("round-trips values under the wallet's storage keys", async () => {
    const { items, kv } = memoryKv();
    const s = mk(kv);
    expect(await run(s.get("linkshu.counter"))).toBeNull();
    await run(s.set("linkshu.counter", "7"));
    expect(await run(s.get("linkshu.counter"))).toBe("7");
    expect(items.get("linky.linkshu.value.linkshu.counter")).toBe("7");
    await run(s.remove("linkshu.counter"));
    expect(await run(s.get("linkshu.counter"))).toBeNull();
    expect(items.size).toBe(0);
  });
});
describe("storage leases", () => {
  it("refuses a held key until its ttl passes", async () => {
    vi.useFakeTimers();
    const s = mk();
    const a = await acq(s, "linkshu.lock", 1_000);
    expect(a).not.toBeNull();
    expect(await acq(s, "linkshu.lock", 1_000)).toBeNull();
    await vi.advanceTimersByTimeAsync(1_001);
    const b = await acq(s, "linkshu.lock", 1_000);
    expect(b).not.toBeNull();
    expect(b).not.toBe(a);
  });
  it("releases only when the caller holds the live lease", async () => {
    const s = mk();
    const [other, held] = [await acq(s, "linkshu.other"), await acq(s)];
    if (other === null || held === null) throw new Error("lease not acquired");
    await run(s.releaseLease("linkshu.lock", other));
    expect(await acq(s)).toBeNull();
    await run(s.releaseLease("linkshu.lock", held));
    expect(await acq(s)).not.toBeNull();
  });
  it("lets exactly one of two racing claims hold a key", async () => {
    const s = mk();
    for (let i = 0; i < 20; i += 1) {
      const k = `linkshu.lock.${i}`;
      const res = await Promise.all([acq(s, k), acq(s, k)]);
      expect(res.filter((l) => l !== null)).toHaveLength(1);
    }
  });
  it("holds the wallet-work guard across a lease and refuses acquisition when the guard rejects", async () => {
    let active = 0;
    const s = mk(
      memoryKv().kv,
      () => (active++, Promise.resolve(() => void active--)),
    );
    const lease = await acq(s);
    expect(active).toBe(1);
    expect(await acq(s)).toBeNull();
    expect(active).toBe(1);
    if (lease === null) throw new Error("lease not acquired");
    await run(s.releaseLease("linkshu.other", lease));
    expect(active).toBe(1);
    await run(s.releaseLease("linkshu.lock", lease));
    expect(active).toBe(0);
    const blocked = mk(memoryKv().kv, () =>
      Promise.reject(new Error("wipe pending")),
    );
    expect(await acq(blocked)).toBeNull();
  });
});
