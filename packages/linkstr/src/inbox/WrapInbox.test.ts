import { Deferred, Duration, Effect, Layer, Scope, Stream } from "effect";
import type { Event as NostrToolsEvent } from "nostr-tools";
import { ClientId, RelayUrl, RumorId, UnixSeconds } from "../domain/primitives";
import { wrapRumorFor } from "../internal/giftWrap";
import { rumorWithHash } from "../internal/nostrEvent";
import { encodeReactionRumor } from "../reactions/codec";
import { Emoji, ReactionDraft } from "../reactions/domain";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import {
  makeRelayPoolTransport,
  NostrTransport,
} from "../services/NostrTransport";
import type { NostrTransportService } from "../services/NostrTransport";
import { RelayPolicy, type RelayPolicyService } from "../services/RelayPolicy";
import { eventually, FakeRelay, makeIdentity, poolFor } from "../testing";
import { InboxCursorStore } from "./InboxCursorStore";
import { WrapInbox } from "./WrapInbox";
import type {
  DeliveredInboxEvent,
  WrapInboxEvent,
  WrapInboxFeed,
} from "./WrapInbox";

const alice = makeIdentity();
const bob = makeIdentity();
const carol = makeIdentity();

const relayA = RelayUrl.make("wss://relay-a.test");
const relayB = RelayUrl.make("wss://relay-b.test");

const sentAt = UnixSeconds.make(1_754_000_000);

const reactionWrap = (emoji: string, recipient = alice.pubkey) => {
  const rumor = encodeReactionRumor(
    new ReactionDraft({
      to: alice.pubkey,
      target: RumorId.make("ab".repeat(32)),
      targetKind: "text",
      targetAuthor: alice.pubkey,
      emoji: Emoji.make(emoji),
    }),
    bob.pubkey,
    sentAt,
    ClientId.make("client-1"),
  );
  return wrapRumorFor(rumor, bob.secretKey, recipient);
};

/** Two wraps whose randomized NIP-59 timestamps differ, oldest first. */
const distinctlyTimedWraps = (): [NostrToolsEvent, NostrToolsEvent] => {
  for (;;) {
    const [first, second] = [reactionWrap("👍"), reactionWrap("🔥")].sort(
      (a, b) => a.created_at - b.created_at,
    );
    if (
      first !== undefined &&
      second !== undefined &&
      first.created_at < second.created_at
    )
      return [first, second];
  }
};

const recordingCursorStore = (initial: UnixSeconds | null = null) => {
  const saved: Array<UnixSeconds> = [];
  let cursor = initial;
  const layer = Layer.succeed(InboxCursorStore, {
    load: Effect.sync(() => cursor),
    save: (next: UnixSeconds) =>
      Effect.sync(() => {
        cursor = next;
        saved.push(next);
      }),
  });
  return { layer, saved };
};

interface Backfill {
  /** Replaces the stored-wrap fetch, e.g. to hold a page back. */
  readonly fetch?: NostrTransportService["fetch"];
}

const dependenciesFor = (
  fakes: Array<[RelayUrl, FakeRelay]>,
  cursorStore: Layer.Layer<InboxCursorStore> = InboxCursorStore.inMemory,
  backfill: Backfill = {},
  policy?: RelayPolicyService,
) =>
  WrapInbox.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        LinkstrIdentity.fromSecretKey(alice.secretKey),
        RelayPolicy.fixed(
          policy ?? {
            readRelays: fakes.map(([url]) => url),
            writeRelays: [],
          },
        ),
        Layer.succeed(NostrTransport, {
          ...makeRelayPoolTransport(poolFor(new Map(fakes))),
          fetch: backfill.fetch ?? (() => Effect.succeed([])),
        }),
        cursorStore,
      ),
    ),
  );

interface Harness {
  readonly feed: WrapInboxFeed;
  readonly collected: Array<DeliveredInboxEvent>;
}

const eventsOf = (
  collected: ReadonlyArray<DeliveredInboxEvent>,
): Array<WrapInboxEvent> => collected.map((delivered) => delivered.event);

const runOpen = <A, E>(
  fakes: Array<[RelayUrl, FakeRelay]>,
  options: {
    since?: UnixSeconds;
    cursorStore?: Layer.Layer<InboxCursorStore>;
    /** Confirm every event as soon as it is collected; default true. */
    autoAck?: boolean;
    backfill?: Backfill;
    policy?: RelayPolicyService;
  },
  body: (harness: Harness) => Effect.Effect<A, E, Scope.Scope>,
): Promise<A> =>
  Effect.gen(function* () {
    const inbox = yield* WrapInbox;
    const feed = yield* inbox.open({
      resubscribeDelay: Duration.millis(10),
      ...(options.since === undefined ? {} : { since: options.since }),
    });
    const collected: Array<DeliveredInboxEvent> = [];
    yield* Effect.forkScoped(
      Stream.runForEach(feed.events, (event) =>
        Effect.andThen(
          Effect.sync(() => collected.push(event)),
          options.autoAck === false ? Effect.void : event.ack,
        ),
      ),
    );
    return yield* body({ feed, collected });
  }).pipe(
    Effect.scoped,
    Effect.provide(
      dependenciesFor(
        fakes,
        options.cursorStore,
        options.backfill,
        options.policy,
      ),
    ),
    Effect.runPromise,
  );

describe("WrapInbox", () => {
  it("uses the first authentic push wrap even if another relay never answers", async () => {
    const wrap = reactionWrap("👍");
    const layer = dependenciesFor(
      [
        [relayA, new FakeRelay()],
        [relayB, new FakeRelay()],
      ],
      InboxCursorStore.inMemory,
      {
        fetch: (relay) =>
          relay === relayA
            ? Effect.never
            : Effect.succeed([{ ...wrap, sig: "0".repeat(128) }, wrap]),
      },
    );
    const event = await Effect.flatMap(WrapInbox, (inbox) =>
      inbox.fetchWrapEvent(wrap.id, { timeout: "2 seconds" }),
    ).pipe(Effect.provide(layer), Effect.runPromise);
    expect(event?._tag).toBe("ReactionAdded");
  });

  it("routes group text separately and never applies group actions to direct messages", async () => {
    const fake = new FakeRelay();
    const members = [alice.pubkey, bob.pubkey, carol.pubkey].sort();
    const recipients = [
      ["p", carol.pubkey],
      ["p", alice.pubkey],
      ["p", alice.pubkey],
    ];
    const wrap = (kind: number, tags: string[][], content = "hello") =>
      wrapRumorFor(
        rumorWithHash({
          pubkey: bob.pubkey,
          created_at: sentAt,
          kind,
          tags,
          content,
        }),
        bob.secretKey,
        alice.pubkey,
      );
    const target = ["e", "ab".repeat(32)];
    const wraps = [
      wrap(14, recipients),
      wrap(14, [
        ["p", carol.pubkey],
        ["p", makeIdentity().pubkey],
      ]),
      wrap(14, [
        ["p", alice.pubkey],
        ["p", "bad"],
      ]),
      wrap(14, [...recipients, ["edited_from", "ab".repeat(32)]]),
      wrap(15, recipients),
      wrap(7, recipients, "👍"),
      wrap(7, [...recipients, target], ""),
      wrap(5, [...recipients, ["e", "bad"]], ""),
      wrap(7, [...recipients, target], "👍"),
      wrap(5, [...recipients, target, ["k", "14"]], ""),
      wrap(5, [...recipients, target], ""),
    ];
    await runOpen([[relayA, fake]], {}, ({ collected }) =>
      Effect.gen(function* () {
        yield* eventually(() => fake.subscriptions.length === 1);
        for (const event of wraps) fake.emit(event);
        yield* eventually(() => collected.length === wraps.length);
        const events = eventsOf(collected);
        const delivered = events.filter(
          (event) => event._tag !== "WrapDropped",
        );
        expect(delivered).toHaveLength(5);
        for (const event of delivered)
          expect(event).toMatchObject({
            _tag: "GroupMessageReceived",
            members,
            from: bob.pubkey,
            sentAt,
          });
        expect(delivered).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ text: "hello", subject: null }),
            ...["edit", "reaction", "delete", "retract"].map((kind) =>
              expect.objectContaining({
                action: expect.objectContaining({ kind, target: target[1] }),
              }),
            ),
          ]),
        );
      }),
    );
  });

  it("holds the cursor while an older wrap delivered out of order is unconfirmed", async () => {
    const fakeA = new FakeRelay();
    const [older, newer] = distinctlyTimedWraps();
    const store = recordingCursorStore();

    await runOpen(
      [[relayA, fakeA]],
      { cursorStore: store.layer, autoAck: false },
      ({ collected }) =>
        Effect.gen(function* () {
          yield* eventually(() => fakeA.subscriptions.length === 1);
          fakeA.emit(newer);
          fakeA.emit(older);
          fakeA.eose();
          yield* eventually(() => collected.length === 2);
          yield* Effect.sleep(Duration.millis(20));

          const [newerEvent, olderEvent] = collected;
          assert(newerEvent !== undefined && olderEvent !== undefined);
          yield* newerEvent.ack;
          expect(store.saved).toEqual([]);

          yield* olderEvent.ack;
          expect(store.saved).toEqual([newer.created_at]);
        }),
    );
  });

  it("receives from fixed senders and the DM inbox, deduping a shared wrap", async () => {
    const fakeA = new FakeRelay();
    const fakeB = new FakeRelay();
    const wrap = reactionWrap("👍");
    const laterWrap = reactionWrap("🔥");

    await runOpen(
      [
        [relayA, fakeA],
        [relayB, fakeB],
      ],
      { policy: { readRelays: [relayA], dmRelays: [relayB], writeRelays: [] } },
      ({ collected }) =>
        Effect.gen(function* () {
          yield* eventually(
            () =>
              fakeA.subscriptions.length === 1 &&
              fakeB.subscriptions.length === 1,
          );
          fakeA.emit(wrap);
          fakeB.emit(wrap);
          fakeB.emit(laterWrap);
          yield* eventually(() => collected.length === 2);
          expect(eventsOf(collected)).toEqual([
            expect.objectContaining({ _tag: "ReactionAdded", emoji: "👍" }),
            expect.objectContaining({ _tag: "ReactionAdded", emoji: "🔥" }),
          ]);
        }),
    );
  });

  it("surfaces misaddressed, forged and malformed wraps as WrapDropped", async () => {
    const fakeA = new FakeRelay();
    const misaddressed = reactionWrap("👍", carol.pubkey);
    const authentic = reactionWrap("🔥");
    const forged = { ...authentic, id: authentic.id, content: "not-a-seal" };

    await runOpen([[relayA, fakeA]], {}, ({ collected }) =>
      Effect.gen(function* () {
        yield* eventually(() => fakeA.subscriptions.length === 1);
        fakeA.emit(misaddressed);
        fakeA.emit(forged);
        fakeA.emit({
          id: "not-hex",
          pubkey: alice.pubkey,
          created_at: 1,
          kind: 1059,
          tags: [],
          content: "x",
          sig: "x",
        });
        yield* eventually(() => collected.length === 3);
        expect(eventsOf(collected)).toEqual([
          expect.objectContaining({
            _tag: "WrapDropped",
            wrapId: misaddressed.id,
            reason: "not-addressed-to-me",
          }),
          expect.objectContaining({
            _tag: "WrapDropped",
            wrapId: authentic.id,
            reason: "invalid-wrap",
          }),
          expect.objectContaining({
            _tag: "WrapDropped",
            wrapId: null,
            reason: "malformed-wrap",
          }),
        ]);
      }),
    );
  });

  it("does not let a tampered copy suppress the honest wrap from another relay", async () => {
    const fakeA = new FakeRelay();
    const fakeB = new FakeRelay();
    const wrap = reactionWrap("👍");
    const tampered = { ...wrap, content: "not-a-seal" };

    await runOpen(
      [
        [relayA, fakeA],
        [relayB, fakeB],
      ],
      {},
      ({ collected }) =>
        Effect.gen(function* () {
          yield* eventually(
            () =>
              fakeA.subscriptions.length === 1 &&
              fakeB.subscriptions.length === 1,
          );
          fakeA.emit(tampered);
          yield* eventually(() => collected.length === 1);
          fakeB.emit(wrap);
          yield* eventually(() => collected.length === 2);
          expect(eventsOf(collected)).toEqual([
            expect.objectContaining({
              _tag: "WrapDropped",
              wrapId: wrap.id,
              reason: "invalid-wrap",
            }),
            expect.objectContaining({ _tag: "ReactionAdded", emoji: "👍" }),
          ]);
        }),
    );
  });
});

describe("WrapInbox backfill", () => {
  it("holds the cursor until the walk has finished", async () => {
    const fakeA = new FakeRelay();
    const [older, newer] = distinctlyTimedWraps();
    const store = recordingCursorStore();
    const lastPage = Effect.runSync(Deferred.make<void>());
    let fetches = 0;
    const fetch: NostrTransportService["fetch"] = () =>
      fetches++ === 0
        ? Effect.succeed([older])
        : Effect.as(Deferred.await(lastPage), []);

    await runOpen(
      [[relayA, fakeA]],
      { cursorStore: store.layer, backfill: { fetch } },
      ({ collected }) =>
        Effect.gen(function* () {
          yield* eventually(() => fakeA.subscriptions.length === 1);
          fakeA.eose();
          fakeA.emit(newer);
          yield* eventually(() => collected.length === 2 && fetches === 2);
          expect(store.saved).toEqual([]);

          yield* Deferred.succeed(lastPage, undefined);
          yield* eventually(() => store.saved.length === 1);
          expect(store.saved).toEqual([newer.created_at]);
        }),
    );
  });

  it("reaches every stored wrap when an older-dated one is published into an open page", async () => {
    const fakeA = new FakeRelay();
    const [published, ...stored] = ["👍", "🔥", "🎉", "👀", "🙏"]
      .map((emoji) => reactionWrap(emoji))
      .sort((a, b) => a.created_at - b.created_at);
    if (published === undefined) throw new Error("no wrap");
    const held = [...stored];
    const fetch: NostrTransportService["fetch"] = (_, { until = Infinity }) =>
      Effect.sync(() => {
        const page = held
          .filter((wrap) => wrap.created_at <= until)
          .sort((a, b) => b.created_at - a.created_at)
          .slice(0, 2);
        if (held.includes(published)) return page;
        held.push(published);
        fakeA.emit(published);
        return [...page, published];
      });

    await runOpen([[relayA, fakeA]], { backfill: { fetch } }, (harness) =>
      Effect.gen(function* () {
        yield* eventually(() => fakeA.subscriptions.length === 1);
        fakeA.eose();
        yield* harness.feed.caughtUp;
        expect(harness.collected.map(({ wrapId }) => wrapId).sort()).toEqual(
          held.map(({ id }) => id).sort(),
        );
      }),
    );
  });
});
