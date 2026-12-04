import {
  HANDLED_WRAPS_FLUSH_DELAY_MS,
  kvHandledWrapStore,
} from "@linky-fit/linky-core/lib/handledWrapStore";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { memoryKv } from "@linky-fit/linky-core/testing/appRegistry";
import { HandledWrapStore, UnixSeconds, WrapId } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handledWrapStorage } from "./handledWrapStorage";

const pubkey = makeIdentity().pubkey;
const wrap = WrapId.make("b".repeat(64));

const recordHandled = async (kv: KeyValuePort) => {
  const store = Effect.runSync(
    Effect.provide(
      Effect.map(HandledWrapStore, (store) => store),
      kvHandledWrapStore(kv, pubkey),
    ),
  );
  Effect.runSync(store.record(wrap, UnixSeconds.make(1_700_000_000)));
  await vi.advanceTimersByTimeAsync(HANDLED_WRAPS_FLUSH_DELAY_MS);
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("handledWrapStorage", () => {
  it("keeps a temporary session's handled wraps out of the device's storage", async () => {
    const device = memoryKv();
    await recordHandled(handledWrapStorage(device.kv, true));
    expect([...device.items.keys()]).toEqual([]);
  });

  it("records a persistent session's handled wraps on the device", async () => {
    const device = memoryKv();
    await recordHandled(handledWrapStorage(device.kv, false));
    expect([...device.items.keys()]).toHaveLength(1);
  });
});
