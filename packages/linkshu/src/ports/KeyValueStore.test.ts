import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { makeInMemoryKeyValueStore } from "./index";

describe("inMemoryKeyValueStore", () => {
  it("enforces exclusive leases, ignores foreign release/renew, and expires after ttl", async () => {
    const kv = makeInMemoryKeyValueStore();
    const l1 = await Effect.runPromise(kv.tryAcquireLease("k", 60_000));
    assert(l1 !== null);
    expect(await Effect.runPromise(kv.tryAcquireLease("k", 60_000))).toBeNull();
    const foreign = await Effect.runPromise(
      kv.tryAcquireLease("other", 60_000),
    );
    assert(foreign !== null);
    await Effect.runPromise(kv.releaseLease("k", foreign));
    expect(await Effect.runPromise(kv.tryAcquireLease("k", 60_000))).toBeNull();
    await Effect.runPromise(kv.releaseLease("k", l1));
    expect(
      await Effect.runPromise(kv.tryAcquireLease("k", 60_000)),
    ).not.toBeNull();
    const kv2 = makeInMemoryKeyValueStore();
    const res = await Effect.runPromise(
      Effect.gen(function* () {
        const l = yield* kv2.tryAcquireLease("k", 1_000);
        const f = yield* kv2.tryAcquireLease("other", 1_000);
        assert(l !== null && f !== null);
        yield* TestClock.adjust("800 millis");
        yield* kv2.renewLease("k", f, 60_000);
        yield* kv2.renewLease("k", l, 1_000);
        yield* TestClock.adjust("800 millis");
        const alive = yield* kv2.tryAcquireLease("k", 1_000);
        yield* TestClock.adjust("201 millis");
        const expired = yield* kv2.tryAcquireLease("k", 1_000);
        return [alive, expired !== null];
      }).pipe(Effect.provide(TestClock.layer())),
    );
    expect(res).toEqual([null, true]);
  });
});
