import { describe, expect, it } from "bun:test";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { makeFileKeyValueStore } from "./fileKeyValueStore";

/** A fresh path plus a factory, so a test can simulate a process restart. */
const wallet = () => {
  const filePath = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "linkshu-cli-")),
    "kv.json",
  );
  return { filePath, open: () => makeFileKeyValueStore(filePath) };
};

describe("fileKeyValueStore leases", () => {
  it("keeps the lease held across a process restart", async () => {
    const { open } = wallet();
    expect(
      await Effect.runPromise(open().tryAcquireLease("counter", 5_000)),
    ).not.toBeNull();
    expect(
      await Effect.runPromise(open().tryAcquireLease("counter", 5_000)),
    ).toBeNull();
  });

  it("ignores a release from someone who no longer holds it", async () => {
    const store = wallet().open();
    const stale = await Effect.runPromise(store.tryAcquireLease("counter", 1));
    if (stale === null)
      throw new Error("expected the first acquisition to win");
    await Bun.sleep(10);

    const current = await Effect.runPromise(
      store.tryAcquireLease("counter", 5_000),
    );
    await Effect.runPromise(store.releaseLease("counter", stale));

    expect(current).not.toBeNull();
    expect(
      await Effect.runPromise(store.tryAcquireLease("counter", 5_000)),
    ).toBeNull();
  });

  it("keeps a renewed lease from another process past its first ttl", async () => {
    const { open } = wallet();
    const reacquired = await Effect.runPromise(
      Effect.gen(function* () {
        const lease = yield* open().tryAcquireLease("counter", 1_000);
        if (lease === null)
          throw new Error("expected the first acquisition to win");
        yield* TestClock.adjust("800 millis");
        yield* open().renewLease("counter", lease, 1_000);
        yield* TestClock.adjust("800 millis");
        return yield* open().tryAcquireLease("counter", 1_000);
      }).pipe(Effect.provide(TestClock.layer())),
    );

    expect(reacquired).toBeNull();
  });
});
