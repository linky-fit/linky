import { Duration, Effect } from "effect";
import { TestClock } from "effect/testing";
import type { Filter } from "nostr-tools";
import { RelayUrl } from "../domain/primitives";
import type { Pubkey } from "../domain/primitives";
import type { SubscribeOptions } from "../services/NostrTransport";
import { makeIdentity } from "../testing";
import type { WatchCoverage } from "../watch/WatchCoverageStore";
import { watchAuthors } from "./watchAuthors";

const alice = makeIdentity().pubkey;
const bob = makeIdentity().pubkey;
const relayA = RelayUrl.make("wss://relay-a.test");
const relayB = RelayUrl.make("wss://relay-b.test");
const KIND = 0;
const HOUR = 60 * 60;
const DAY = 24 * HOUR;
const now = Math.floor(Date.now() / 1000);

interface Asked {
  readonly relay: RelayUrl;
  readonly filters: ReadonlyArray<Filter>;
  readonly options: SubscribeOptions | undefined;
}

interface Session {
  readonly authors: ReadonlyArray<Pubkey>;
  /** The consumer's cache when the watch opens. */
  readonly cached?: Readonly<Record<Pubkey, number>>;
  /** What the watch gives the consumer before `answer` runs. */
  readonly seen?: Readonly<Record<Pubkey, number>>;
  readonly answer?: (asked: Asked) => void;
  /** False for a consumer that stops before it handled what arrived. */
  readonly handles?: boolean;
}

/** A device over several watches, keeping its coverage in between. */
const makeDevice = (coverage: WatchCoverage | null = null) => {
  let stored = coverage;
  const watch = async ({
    authors,
    cached = {},
    seen = {},
    answer = ({ options }) => options?.onReplayed?.(),
    handles = true,
  }: Session): Promise<ReadonlyArray<Asked>> => {
    const asked: Array<Asked> = [];
    const pending: Array<Effect.Effect<void>> = [];
    await Effect.gen(function* () {
      yield* watchAuthors({
        transport: {
          publish: () => Effect.die("publish not under test"),
          fetch: () => Effect.die("fetch not under test"),
          subscribe: (relay, filters, _onEvent, options) =>
            Effect.suspend(() => {
              asked.push({ relay, filters, options });
              return Effect.never;
            }),
        },
        coverageStore: {
          load: () => Effect.sync(() => stored),
          save: (_kind, next) =>
            Effect.sync(() => {
              stored = next;
            }),
        },
        relays: [relayA, relayB],
        kind: KIND,
        authors,
        resubscribeDelay: Duration.seconds(5),
        cachedUpdatedAt: (author) => cached[author],
        seenUpdatedAt: (author) => seen[author],
        onEvent: () => {},
        afterEvents: (effect) => pending.push(effect),
      });
      yield* Effect.promise(() =>
        expect.poll(() => asked.length, { interval: 5 }).toBe(2),
      );
      asked.forEach(answer);
      if (handles) yield* Effect.all(pending);
    }).pipe(Effect.scoped, Effect.runPromise);
    return asked;
  };
  return { watch };
};

/** The moment a relay is asked for an author's events since; null for all of them. */
const sinceOf = (
  asked: ReadonlyArray<Asked>,
  relay: RelayUrl,
  author: Pubkey,
): number | null | undefined => {
  const filter = asked
    .find((request) => request.relay === relay)
    ?.filters.find(({ authors }) => authors?.includes(author));
  return filter && (filter.since ?? null);
};

const replayedAt = (at: number, fullAt = at): WatchCoverage => ({
  authors: { [alice]: 100 },
  relays: {
    [relayA]: { at, fullAt, missing: [] },
    [relayB]: { at, fullAt, missing: [] },
  },
});

describe("watchAuthors", () => {
  it("asks for a day more than what passed since the last replay, and in full for a new author", async () => {
    const device = makeDevice(replayedAt(now - HOUR));
    const asked = await device.watch({
      authors: [alice, bob],
      cached: { [alice]: 100 },
    });
    expect(sinceOf(asked, relayA, alice)).toBe(now - HOUR - DAY);
    expect(sinceOf(asked, relayA, bob)).toBeNull();
  });

  it("asks a relay that did not finish from its own last replay", async () => {
    const device = makeDevice(replayedAt(now - HOUR));
    const cached = { [alice]: 100, [bob]: 200 };
    await device.watch({
      authors: [alice, bob],
      cached,
      answer: ({ relay, options }) =>
        relay === relayA ? options?.onReplayed?.() : options?.onEose?.(),
    });
    const asked = await device.watch({ authors: [alice, bob], cached });
    expect(sinceOf(asked, relayA, bob)).toBeGreaterThanOrEqual(now - DAY);
    expect(sinceOf(asked, relayB, alice)).toBe(now - HOUR - DAY);
    expect(sinceOf(asked, relayB, bob)).toBeNull();
  });

  it("asks in full again when the consumer stopped before it handled the replay", async () => {
    const device = makeDevice();
    await device.watch({ authors: [alice], handles: false });
    const asked = await device.watch({ authors: [alice] });
    expect(sinceOf(asked, relayA, alice)).toBeNull();
  });

  it.each([
    ["lost", {}],
    ["never got the newest of", { [alice]: 100 }],
  ])(
    "asks in full for an author whose events the cache %s",
    async (_, cached) => {
      const device = makeDevice();
      await device.watch({ authors: [alice], seen: { [alice]: 200 } });
      const asked = await device.watch({ authors: [alice], cached });
      expect(sinceOf(asked, relayA, alice)).toBeNull();
    },
  );

  it("asks in full on every opening for an author without a cached event", async () => {
    const device = makeDevice();
    const watching = { authors: [alice, bob], cached: { [alice]: 100 } };
    await device.watch(watching);
    const asked = await device.watch(watching);
    expect(sinceOf(asked, relayA, alice)).not.toBeNull();
    expect(sinceOf(asked, relayA, bob)).toBeNull();
  });

  it("asks in full for an author who was not watched in between", async () => {
    const device = makeDevice(replayedAt(now - HOUR));
    const cached = { [alice]: 100, [bob]: 200 };
    await device.watch({ authors: [bob], cached });
    const asked = await device.watch({ authors: [alice, bob], cached });
    expect(sinceOf(asked, relayA, alice)).toBeNull();
    expect(sinceOf(asked, relayA, bob)).not.toBeNull();
  });

  it("asks in full again after a day of staying open, and for recent events when it reconnects before", async () => {
    const asked: Array<ReadonlyArray<Filter>> = [];
    let saved: WatchCoverage | undefined;
    let disconnect = () => {};
    await Effect.gen(function* () {
      yield* TestClock.setTime(now * 1000);
      yield* watchAuthors({
        transport: {
          publish: () => Effect.die("publish not under test"),
          fetch: () => Effect.die("fetch not under test"),
          subscribe: (_relay, filters, _onEvent, options) =>
            Effect.callback((resume) => {
              asked.push(filters);
              disconnect = () => resume(Effect.succeed("closed"));
              options?.onReplayed?.();
            }),
        },
        coverageStore: {
          load: () => Effect.succeed(null),
          save: (_, next) =>
            Effect.sync(() => {
              saved = next;
            }),
        },
        relays: [relayA],
        kind: KIND,
        authors: [alice, bob],
        resubscribeDelay: Duration.seconds(5),
        cachedUpdatedAt: (author) => (author === alice ? 100 : undefined),
        seenUpdatedAt: () => undefined,
        onEvent: () => {},
        afterEvents: (effect) => Effect.runSync(effect),
      });
      yield* TestClock.adjust(Duration.hours(20));
      disconnect();
      yield* TestClock.adjust(Duration.hours(3));
      expect(asked.map(([filter]) => filter?.since)).toEqual([
        undefined,
        now - DAY,
      ]);
      expect(asked[1]?.find((filter) => filter.authors?.includes(bob))).toEqual(
        {
          authors: [bob],
          kinds: [KIND],
        },
      );
      yield* TestClock.adjust(Duration.hours(2));
      expect(asked.map(([filter]) => filter?.since)).toEqual([
        undefined,
        now - DAY,
        undefined,
      ]);
      expect(saved?.relays[relayA]?.fullAt).toBeGreaterThanOrEqual(now + DAY);
      expect(saved?.relays[relayA]?.at).toBeGreaterThanOrEqual(now + DAY);
    }).pipe(
      Effect.scoped,
      Effect.provide(TestClock.layer()),
      Effect.runPromise,
    );
  });

  it.each([
    ["a day after the last full replay", replayedAt(now - HOUR, now - DAY)],
    ["when the clock was set back", replayedAt(now + HOUR)],
  ])("asks in full %s", async (_, coverage) => {
    const device = makeDevice(coverage);
    const asked = await device.watch({
      authors: [alice],
      cached: { [alice]: 100 },
    });
    expect(sinceOf(asked, relayA, alice)).toBeNull();
  });
});
