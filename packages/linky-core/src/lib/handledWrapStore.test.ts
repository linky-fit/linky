import { HandledWrapStore, UnixSeconds, WrapId } from "@linky-fit/linkstr";
import type { Pubkey } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryKv } from "../testing/appRegistry";
import type { KeyValuePort } from "../platform/ports";
import {
  HANDLED_WRAPS_FLUSH_DELAY_MS,
  handledWrapsKeyPrefix,
  kvHandledWrapStore,
} from "./handledWrapStore";

const DAY = 24 * 60 * 60;
const alice = makeIdentity().pubkey;
const bob = makeIdentity().pubkey;
const wrap = (n: number) => WrapId.make(n.toString(16).padStart(64, "0"));
const dayStart = (day: number) => UnixSeconds.make(day * DAY);
const DAY_ONE = 20_000;

/** Opens the store the way a runtime build does: a fresh instance over the device's kv. */
const openStore = (kv: KeyValuePort, pubkey: Pubkey) =>
  Effect.runSync(
    Effect.provide(
      Effect.map(HandledWrapStore, (store) => store),
      kvHandledWrapStore(kv, pubkey),
    ),
  );

const flushed = () => vi.advanceTimersByTimeAsync(HANDLED_WRAPS_FLUSH_DELAY_MS);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("kvHandledWrapStore", () => {
  it("keeps one key per identity and day of the wraps, holding their ids separated by spaces", async () => {
    const { items, kv } = memoryKv();
    const store = openStore(kv, alice);

    Effect.runSync(store.record(wrap(1), dayStart(DAY_ONE)));
    Effect.runSync(
      store.record(wrap(2), UnixSeconds.make(DAY_ONE * DAY + 3600)),
    );
    Effect.runSync(store.record(wrap(3), dayStart(DAY_ONE + 1)));
    expect(items.size).toBe(0);
    await flushed();

    const prefix = handledWrapsKeyPrefix(alice);
    expect(prefix).toBe(`linky.inbox_handled_wraps.${alice}.`);
    expect(Object.fromEntries(items)).toEqual({
      [`${prefix}${DAY_ONE}`]: `${wrap(1)} ${wrap(2)}`,
      [`${prefix}${DAY_ONE + 1}`]: wrap(3),
    });
  });

  it("writes a burst of records once per touched day", async () => {
    const { kv } = memoryKv();
    const setItem = vi.spyOn(kv, "trySetItem");
    const store = openStore(kv, alice);

    for (let n = 0; n < 500; n++)
      Effect.runSync(store.record(wrap(n), dayStart(DAY_ONE + (n % 2))));
    await flushed();

    expect(setItem).toHaveBeenCalledTimes(2);
  });

  it("knows after a restart what it wrote, and loses only the records not yet written", async () => {
    const { kv } = memoryKv();
    const before = openStore(kv, alice);
    Effect.runSync(before.record(wrap(1), dayStart(DAY_ONE)));
    await flushed();
    Effect.runSync(before.record(wrap(2), dayStart(DAY_ONE)));

    const afterCrash = openStore(kv, alice);

    expect(Effect.runSync(afterCrash.has(wrap(1)))).toBe(true);
    expect(Effect.runSync(afterCrash.has(wrap(2)))).toBe(false);
  });

  it("keeps each identity's wraps apart", async () => {
    const { kv } = memoryKv();
    Effect.runSync(openStore(kv, alice).record(wrap(1), dayStart(DAY_ONE)));
    await flushed();

    expect(Effect.runSync(openStore(kv, alice).has(wrap(1)))).toBe(true);
    expect(Effect.runSync(openStore(kv, bob).has(wrap(1)))).toBe(false);
  });

  it("forgets whole days before the backfill start, keeps the day it falls in, and stays bounded", async () => {
    const { items, kv } = memoryKv();
    const store = openStore(kv, alice);
    for (let day = 0; day < 40; day++)
      Effect.runSync(store.record(wrap(day), dayStart(DAY_ONE + day)));
    await flushed();
    expect(items.size).toBe(40);

    const since = UnixSeconds.make((DAY_ONE + 37) * DAY + 600);
    Effect.runSync(store.forgetBefore(since));

    expect([...items.keys()].sort()).toEqual(
      [37, 38, 39].map(
        (day) => `${handledWrapsKeyPrefix(alice)}${DAY_ONE + day}`,
      ),
    );
    expect(Effect.runSync(store.has(wrap(36)))).toBe(false);
    expect(Effect.runSync(store.has(wrap(37)))).toBe(true);
    expect(Effect.runSync(openStore(kv, alice).has(wrap(36)))).toBe(false);
  });

  it("keeps the records of two runtimes writing the same day", async () => {
    const { kv } = memoryKv();
    const first = openStore(kv, alice);
    const second = openStore(kv, alice);

    Effect.runSync(first.record(wrap(1), dayStart(DAY_ONE)));
    Effect.runSync(second.record(wrap(2), dayStart(DAY_ONE)));
    await flushed();

    const reopened = openStore(kv, alice);
    expect(Effect.runSync(reopened.has(wrap(1)))).toBe(true);
    expect(Effect.runSync(reopened.has(wrap(2)))).toBe(true);
  });

  it("ignores what it cannot read as a wrap id", () => {
    const prefix = handledWrapsKeyPrefix(alice);
    const { kv } = memoryKv({
      [`${prefix}${DAY_ONE}`]: `${wrap(1)} not-an-id`,
      [`${prefix}garbage`]: wrap(2),
    });

    const store = openStore(kv, alice);

    expect(Effect.runSync(store.has(wrap(1)))).toBe(true);
    expect(Effect.runSync(store.has(wrap(2)))).toBe(false);
  });
});
