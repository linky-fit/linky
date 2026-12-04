// @vitest-environment jsdom
import { OutboxJobId, OutboxStore } from "@linky-fit/linkstr";
import { Effect, Exit } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { linkstrStorage } from "./linkstrStorage";

describe("linkstrStorage", () => {
  afterEach(() => vi.restoreAllMocks());

  it("fails an outbox write the browser refuses instead of passing it for saved", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    const write = Effect.gen(function* () {
      const store = yield* OutboxStore;
      yield* store.remove(OutboxJobId.make("job"));
    }).pipe(
      Effect.provide(
        OutboxStore.fromStringStorage(linkstrStorage, "linky.outbox"),
      ),
    );

    expect(Exit.isFailure(await Effect.runPromiseExit(write))).toBe(true);
  });
});
