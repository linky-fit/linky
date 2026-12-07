import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { inMemoryKeyValueStore } from "./inMemoryKeyValueStore";
import { KeyValueStore } from "./KeyValueStore";

const run = <A, E>(program: Effect.Effect<A, E, KeyValueStore>): Promise<A> =>
  Effect.runPromise(program.pipe(Effect.provide(inMemoryKeyValueStore)));

describe("inMemoryKeyValueStore", () => {
  it("acquires a lease and refuses a second acquire while it is live", async () => {
    await run(
      Effect.gen(function* () {
        const kv = yield* KeyValueStore;
        const lease = yield* kv.tryAcquireLease("k", 60_000);
        expect(lease).not.toBeNull();
        expect(yield* kv.tryAcquireLease("k", 60_000)).toBeNull();
      }),
    );
  });

  it("ignores release with a foreign lease id; the real id still releases", async () => {
    await run(
      Effect.gen(function* () {
        const kv = yield* KeyValueStore;
        const lease = yield* kv.tryAcquireLease("k", 60_000);
        if (lease === null) throw new Error("expected a lease");
        const foreign = yield* kv.tryAcquireLease("other", 60_000);
        if (foreign === null) throw new Error("expected a lease");
        yield* kv.releaseLease("k", foreign);
        expect(yield* kv.tryAcquireLease("k", 60_000)).toBeNull();
        yield* kv.releaseLease("k", lease);
        expect(yield* kv.tryAcquireLease("k", 60_000)).not.toBeNull();
      }),
    );
  });

  it("keeps a renewed lease past its first ttl, and only for its holder", async () => {
    await run(
      Effect.gen(function* () {
        const kv = yield* KeyValueStore;
        const lease = yield* kv.tryAcquireLease("k", 1_000);
        const foreign = yield* kv.tryAcquireLease("other", 1_000);
        if (lease === null || foreign === null) {
          throw new Error("expected a lease");
        }
        yield* TestClock.adjust("800 millis");
        yield* kv.renewLease("k", foreign, 60_000);
        yield* kv.renewLease("k", lease, 1_000);
        yield* TestClock.adjust("800 millis");
        expect(yield* kv.tryAcquireLease("k", 1_000)).toBeNull();
        yield* TestClock.adjust("201 millis");
        expect(yield* kv.tryAcquireLease("k", 1_000)).not.toBeNull();
      }).pipe(Effect.provide(TestClock.layer())),
    );
  });
});
