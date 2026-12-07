import { Effect, Layer, Stream } from "effect";
import { finalizeEvent } from "nostr-tools";
import type { Event as NostrToolsEvent, Filter } from "nostr-tools";
import { RelayUrl } from "../domain/primitives";
import type { Pubkey } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import type { InspectorEvent } from "../inspector/events";
import {
  AUTHOR_FILTER_LIMIT,
  REQUEST_FILTER_LIMIT,
} from "../internal/authorChunks";
import { NostrTransport } from "../services/NostrTransport";
import type { NostrTransportService } from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";
import type { LinkstrIdentityService } from "../services/LinkstrIdentity";
import { eventually, makeIdentity } from "../testing";
import { ProfileEventDropped } from "./events";
import type { ProfileWatchEvent } from "./events";
import { ProfileWatch } from "./ProfileWatch";

const alice = makeIdentity();
const carol = makeIdentity();

const relayA = RelayUrl.make("wss://relay-a.test");
const relayB = RelayUrl.make("wss://relay-b.test");

const base = 1_754_000_000;

const profileEvent = (
  identity: LinkstrIdentityService,
  content: string,
  createdAt: number,
): NostrToolsEvent =>
  finalizeEvent(
    { kind: 0, tags: [], content, created_at: createdAt },
    identity.secretKey,
  );

interface FakeSubscription {
  readonly relay: RelayUrl;
  readonly filters: ReadonlyArray<Filter>;
  readonly onEvent: (event: NostrToolsEvent) => void;
}

const watchTransport = (
  subscriptions: Array<FakeSubscription>,
): NostrTransportService => ({
  publish: () => Effect.die("publish not under test"),
  subscribe: (relay, filters, onEvent) =>
    Effect.suspend(() => {
      subscriptions.push({ relay, filters, onEvent });
      return Effect.never;
    }),
  fetch: () => Effect.die("fetch not under test"),
});

interface WatchContext {
  readonly subscriptions: Array<FakeSubscription>;
  readonly facts: Array<ProfileWatchEvent>;
  readonly inspected: Array<InspectorEvent>;
}

const withWatch = <A>(
  pubkeys: ReadonlyArray<Pubkey>,
  body: (context: WatchContext) => Effect.Effect<A, Error>,
): Promise<A> => {
  const subscriptions: Array<FakeSubscription> = [];
  const facts: Array<ProfileWatchEvent> = [];
  const inspected: Array<InspectorEvent> = [];
  return Effect.gen(function* () {
    const inspector = yield* Inspector;
    yield* Effect.forkScoped(
      Stream.runForEach(inspector.events, (event) =>
        Effect.sync(() => inspected.push(event)),
      ),
    );
    const profileWatch = yield* ProfileWatch;
    const stream = yield* profileWatch.watch(pubkeys);
    yield* Effect.forkScoped(
      Stream.runForEach(stream, (fact) => Effect.sync(() => facts.push(fact))),
    );
    const requestsPerKind = Math.ceil(
      Math.ceil(new Set(pubkeys).size / AUTHOR_FILTER_LIMIT) /
        REQUEST_FILTER_LIMIT,
    );
    const expectedSubscriptions = requestsPerKind * 2 * 2;
    yield* eventually(() => subscriptions.length === expectedSubscriptions);
    return yield* body({ subscriptions, facts, inspected });
  }).pipe(
    Effect.scoped,
    Effect.provide(
      ProfileWatch.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(NostrTransport, watchTransport(subscriptions)),
            RelayPolicy.fixed({
              readRelays: [relayA, relayB],
              writeRelays: [],
            }),
          ),
        ),
        Layer.provideMerge(Inspector.live),
      ),
    ),
    Effect.runPromise,
  );
};

const droppedWith = (inspected: ReadonlyArray<InspectorEvent>) =>
  inspected.flatMap((event) =>
    event._tag === "ProfileWatchRouted" &&
    event.event instanceof ProfileEventDropped
      ? [event.event]
      : [],
  );

describe("ProfileWatch", () => {
  it("routes profile events newest-wins across relays", () =>
    withWatch([alice.pubkey], ({ facts, inspected, subscriptions }) =>
      Effect.gen(function* () {
        const first = profileEvent(
          alice,
          JSON.stringify({ name: "alice", display_name: "Alice" }),
          base + 10,
        );
        subscriptions[0]?.onEvent(first);
        yield* eventually(() => facts.length === 1);
        expect(facts[0]).toEqual(
          expect.objectContaining({
            _tag: "ProfileUpdated",
            pubkey: alice.pubkey,
            updatedAt: base + 10,
            metadata: expect.objectContaining({
              name: "alice",
              displayName: "Alice",
            }),
          }),
        );

        // A lagging relay replaying an older or equal event must not downgrade.
        subscriptions[1]?.onEvent(
          profileEvent(alice, JSON.stringify({ name: "old" }), base + 5),
        );
        subscriptions[1]?.onEvent(first);
        const newer = profileEvent(
          alice,
          JSON.stringify({ name: "newer" }),
          base + 20,
        );
        subscriptions[1]?.onEvent(newer);
        yield* eventually(() => facts.length === 2);
        expect(facts[1]).toEqual(
          expect.objectContaining({
            _tag: "ProfileUpdated",
            updatedAt: base + 20,
          }),
        );
        yield* eventually(
          () =>
            droppedWith(inspected).filter((drop) => drop.reason === "stale")
              .length === 2,
        );
      }),
    ));

  it("drops malformed kind-0 content without ending the stream", () =>
    withWatch([alice.pubkey], ({ facts, inspected, subscriptions }) =>
      Effect.gen(function* () {
        subscriptions[0]?.onEvent(profileEvent(alice, "not json", base + 1));
        subscriptions[0]?.onEvent(profileEvent(alice, '"a string"', base + 2));
        subscriptions[0]?.onEvent(
          profileEvent(alice, JSON.stringify({ name: "ok" }), base + 3),
        );
        yield* eventually(() => facts.length === 1);
        expect(facts[0]).toEqual(
          expect.objectContaining({ _tag: "ProfileUpdated" }),
        );
        yield* eventually(
          () =>
            droppedWith(inspected).filter(
              (drop) => drop.reason === "malformed-profile",
            ).length === 2,
        );
      }),
    ));

  it("drops unwatched authors, tampered events and unsupported kinds", () =>
    withWatch([alice.pubkey], ({ facts, inspected, subscriptions }) =>
      Effect.gen(function* () {
        subscriptions[0]?.onEvent(
          profileEvent(carol, JSON.stringify({ name: "carol" }), base + 1),
        );
        subscriptions[0]?.onEvent({
          ...profileEvent(alice, JSON.stringify({ name: "real" }), base + 2),
          content: JSON.stringify({ name: "forged" }),
        });
        subscriptions[0]?.onEvent(
          finalizeEvent(
            { kind: 1, tags: [], content: "note", created_at: base + 3 },
            alice.secretKey,
          ),
        );
        yield* eventually(() => droppedWith(inspected).length === 3);
        expect(facts).toHaveLength(0);
      }),
    ));

  it("drops events at or before knownUpdatedAt as stale before verifying signatures", () => {
    const subscriptions: Array<FakeSubscription> = [];
    const facts: Array<ProfileWatchEvent> = [];
    const inspected: Array<InspectorEvent> = [];
    return Effect.gen(function* () {
      const inspector = yield* Inspector;
      yield* Effect.forkScoped(
        Stream.runForEach(inspector.events, (event) =>
          Effect.sync(() => inspected.push(event)),
        ),
      );
      const profileWatch = yield* ProfileWatch;
      const stream = yield* profileWatch.watch([alice.pubkey], {
        knownUpdatedAt: (pubkey, kind) =>
          pubkey === alice.pubkey && kind === 0 ? base + 10 : undefined,
      });
      yield* Effect.forkScoped(
        Stream.runForEach(stream, (fact) =>
          Effect.sync(() => facts.push(fact)),
        ),
      );
      yield* eventually(() => subscriptions.length === 4);

      // Even a tampered event at the cached watermark drops as stale without verifying.
      subscriptions[0]?.onEvent({
        ...profileEvent(alice, JSON.stringify({ name: "cached" }), base + 10),
        sig: "00".repeat(64),
      });
      subscriptions[0]?.onEvent(
        profileEvent(alice, JSON.stringify({ name: "fresh" }), base + 11),
      );
      yield* eventually(() => facts.length === 1);
      expect(facts[0]).toEqual(
        expect.objectContaining({
          _tag: "ProfileUpdated",
          updatedAt: base + 11,
        }),
      );
      yield* eventually(() => droppedWith(inspected).length === 1);
      expect(droppedWith(inspected).map((drop) => drop.reason)).toEqual([
        "stale",
      ]);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        ProfileWatch.layer.pipe(
          Layer.provideMerge(
            Layer.mergeAll(
              Layer.succeed(NostrTransport, watchTransport(subscriptions)),
              RelayPolicy.fixed({
                readRelays: [relayA, relayB],
                writeRelays: [],
              }),
            ),
          ),
          Layer.provideMerge(Inspector.live),
        ),
      ),
      Effect.runPromise,
    );
  });
});
