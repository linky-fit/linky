# Testing

Two helper sets give you throwaway identities, transport stubs, an in-memory relay and a polling helper, so a test runs in milliseconds with no network. `@linky-fit/linkstr/testing` is a public subpath of the linkstr package and needs Vitest 4 as an optional peer (`bun add --dev vitest`); `@linky-fit/linkstr-react/testing` is the same for linkstr-react. Never import either from production code. Build inbound fixtures through the public send API where you can, as below.

## `@linky-fit/linkstr/testing`

`makeIdentity()` gives a fresh `{ pubkey, secretKey }`. `stubWrapTransport(published, accept?, options?)` and `stubPlainTransport(...)` are `Layer<NostrTransport>`s that record every published event and let `accept(event, relay)` decide the outcome per relay; `recipientOf(event)` and `hasPushMarker(wrap)` read the recorded wraps. Stub transports `die` on `subscribe` and `fetch` unless you pass them in `options`; when a test needs subscriptions, put a `FakeRelay` behind `makeRelayPoolTransport(poolFor(fakes))` and drive it by hand with `emit`, `eose` and `closeFromRelay`. When both sides of an exchange run in the test, `relayBus()` is a transport whose publishes reach every open matching subscription, and `RelayBusPool` lets nostr-tools' own NIP-46 client talk over it. A subscription left without `eose()` for half the EOSE timeout (`eoseTimeout`, 5 s by default) is sent again, so `subscriptions` grows by one. `eventually(predicate, timeout?)` is `expect.poll` inside an Effect (2 s by default; give CPU-heavy waits more), and `stubStorage()` is a `StringStorage` over a `Map` for `OutboxStore` / `InboxCursorStore`.

## A send and an inbound test

Send from bob to alice through a recording stub, keep the copy addressed to alice, then feed it to alice's inbox through a `FakeRelay`:

```ts
import { Duration, Effect, Layer, Stream } from "effect";
import {
  Emoji,
  InboxCursorStore,
  LinkstrIdentity,
  makeRelayPoolTransport,
  NostrTransport,
  ReactionDraft,
  Reactions,
  RelayPolicy,
  RelayUrl,
  RumorId,
  WrapInbox,
  type WrapInboxEvent,
} from "@linky-fit/linkstr";
import {
  eventually,
  FakeRelay,
  makeIdentity,
  poolFor,
  recipientOf,
  stubWrapTransport,
} from "@linky-fit/linkstr/testing";
import type { SignedWrapEvent } from "@linky-fit/linkstr/testing";

const alice = makeIdentity();
const bob = makeIdentity();
const relay = RelayUrl.make("wss://relay.test");

const wrapFromBob = async (): Promise<SignedWrapEvent> => {
  const published: Array<SignedWrapEvent> = [];
  const asBob = Reactions.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        LinkstrIdentity.fromSecretKey(bob.secretKey),
        RelayPolicy.fixed({ readRelays: [relay], writeRelays: [relay] }),
        stubWrapTransport(published),
      ),
    ),
  );
  await Effect.runPromise(
    Effect.flatMap(Reactions, (reactions) =>
      reactions.react(
        new ReactionDraft({
          to: alice.pubkey,
          target: RumorId.make("ab".repeat(32)),
          targetKind: "text",
          targetAuthor: alice.pubkey,
          emoji: Emoji.make("🔥"),
        }),
      ),
    ).pipe(Effect.provide(asBob)),
  );
  const wrap = published.find((event) => recipientOf(event) === alice.pubkey);
  assert(wrap !== undefined);
  return wrap;
};

it("routes a wrap into a typed fact", async () => {
  const wrap = await wrapFromBob();
  const fake = new FakeRelay();
  const layer = WrapInbox.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        LinkstrIdentity.fromSecretKey(alice.secretKey),
        RelayPolicy.fixed({ readRelays: [relay], writeRelays: [] }),
        Layer.succeed(
          NostrTransport,
          makeRelayPoolTransport(poolFor(new Map([[relay, fake]]))),
        ),
        InboxCursorStore.inMemory,
      ),
    ),
  );

  const seen = await Effect.gen(function* () {
    const inbox = yield* WrapInbox;
    const feed = yield* inbox.open({ resubscribeDelay: Duration.millis(10) });
    const collected: Array<WrapInboxEvent> = [];
    yield* Effect.forkScoped(
      Stream.runForEach(feed.events, ({ event }) =>
        Effect.sync(() => collected.push(event)),
      ),
    );
    yield* eventually(() => fake.subscriptions.length === 1);
    fake.eose();
    fake.emit(wrap);
    yield* eventually(() => collected.length === 1);
    return collected;
  }).pipe(Effect.scoped, Effect.provide(layer), Effect.runPromise);

  expect(seen[0]?._tag).toBe("ReactionAdded");
});
```

The `asBob` layer is also the shape of a plain send test: run the operation against it and assert on `published` (`published.map(recipientOf)` holds both copies of a two-copy send). To test the failure path, pass an `accept` function: `stubWrapTransport(published, (wrap) => recipientOf(wrap) === bob.pubkey)` accepts only the self copy, so `react` fails with `RecipientNotReached`.

`fake.emit` before `fake.eose()` yields `delivery: "backfill"`; after it, `"live"`. `eose()` also starts the inbox's backfill walk, whose pages go through `transport.fetch`; to serve stored wraps, spread `makeRelayPoolTransport(...)` and replace its `fetch` with one that answers each page's filter. `fake.closeFromRelay("reason")` ends the subscription so you can watch the resubscribe loop; set `fake.down = true` to make `ensureRelay` reject.

## `@linky-fit/linkstr-react/testing`

`configWith(identity, transport, overrides?)` builds a `LinkstrConfig` on one relay (`relayA`) over the given transport layer; `fakeTransport(published, subscriptions, stored?, fetchedFilters?)` (and `fakeTransportLayer`) accepts every publish, records subscriptions (each with an `eose()` that ends its stored events) and serves `stored` to fetches. `relayA`, `relayB` and `makeIdentity` are re-exported. Drive commands and atoms with a bare `AtomRegistry` instead of rendering; `linkstrCommands(registry)` returns the same commands `useLinkstrCommands()` does:

```ts
import { SeenReceiptDraft, UnixSeconds } from "@linky-fit/linkstr";
import { stubWrapTransport } from "@linky-fit/linkstr/testing";
import type { SignedWrapEvent } from "@linky-fit/linkstr/testing";
import {
  AtomRegistry,
  linkstrCommands,
  linkstrConfigAtom,
} from "@linky-fit/linkstr-react";
import { configWith, makeIdentity } from "@linky-fit/linkstr-react/testing";
import { Exit } from "effect";

it("sends a seen receipt through the configured transport", async () => {
  const alice = makeIdentity();
  const bob = makeIdentity();
  const registry = AtomRegistry.make();
  const published: Array<SignedWrapEvent> = [];
  registry.set(
    linkstrConfigAtom,
    configWith(alice, stubWrapTransport(published)),
  );

  const exit = await linkstrCommands(registry).sendSeenReceipt(
    new SeenReceiptDraft({
      to: bob.pubkey,
      sinceSec: UnixSeconds.make(1_700_000_000),
      seenUpToSec: UnixSeconds.make(1_700_000_100),
    }),
  );

  assert(Exit.isSuccess(exit));
  expect(published).toHaveLength(2);
  registry.dispose();
});
```

For stream atoms (`wrapInboxAtom`, `outboxResultsAtom`, `relayHealthAtom`), set the handler atom, then `registry.mount(atom)` and `expect.poll` on what the handler collected; unmount at the end.
