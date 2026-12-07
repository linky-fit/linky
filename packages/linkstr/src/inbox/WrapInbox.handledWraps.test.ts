import { Duration, Effect, Layer, Stream } from "effect";
import { getEventHash } from "nostr-tools";
import type { Event as NostrToolsEvent, Filter } from "nostr-tools";
import { RelayUrl, UnixSeconds, WrapId } from "../domain/primitives";
import { wrapRumorFor } from "../internal/giftWrap";
import { Rumor } from "../internal/nostrEvent";
import type { NostrTags } from "../internal/nostrEvent";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import {
  makeRelayPoolTransport,
  NostrTransport,
} from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";
import { eventually, FakeRelay, makeIdentity, poolFor } from "../testing";
import { HandledWrapStore } from "./HandledWrapStore";
import type { HandledWrapStoreService } from "./HandledWrapStore";
import { InboxCursorStore } from "./InboxCursorStore";
import { WrapInbox } from "./WrapInbox";
import type { DeliveredInboxEvent } from "./WrapInbox";

const alice = makeIdentity();
const bob = makeIdentity();
const relay = RelayUrl.make("wss://relay-a.test");
const nowSec = () => Math.floor(Date.now() / 1000);
const FIRST_START_SINCE = UnixSeconds.make(nowSec() - 3600);

const chatRumor = (content: string, kind = 14) => {
  const fields = {
    pubkey: bob.pubkey,
    created_at: UnixSeconds.make(nowSec()),
    kind,
    tags: [["p", alice.pubkey]] satisfies NostrTags,
    content,
  };
  return new Rumor({ ...fields, id: getEventHash(fields) });
};

const chatWrap = (content: string): NostrToolsEvent =>
  wrapRumorFor(chatRumor(content), bob.secretKey, alice.pubkey);

/** A plain copy, without the verified mark nostr-tools caches on events it signed. */
const asReceived = (event: NostrToolsEvent): NostrToolsEvent =>
  JSON.parse(JSON.stringify(event));

/** A store kept across starts, as a device keeps it across restarts. */
const recordingStore = () => {
  const dated = new Map<WrapId, UnixSeconds>();
  const service: HandledWrapStoreService = {
    has: (wrapId) => Effect.sync(() => dated.has(wrapId)),
    record: (wrapId, createdAt) =>
      Effect.sync(() => {
        dated.set(wrapId, createdAt);
      }),
    forgetBefore: (since) =>
      Effect.sync(() => {
        for (const [wrapId, createdAt] of dated)
          if (createdAt < since) dated.delete(wrapId);
      }),
  };
  return Layer.succeed(HandledWrapStore, service);
};

const storedPage = (
  stored: ReadonlyArray<NostrToolsEvent>,
  filter: Filter,
): Array<NostrToolsEvent> =>
  stored
    .filter(
      (wrap) =>
        wrap.created_at >= (filter.since ?? 0) &&
        wrap.created_at <= (filter.until ?? Number.MAX_SAFE_INTEGER),
    )
    .sort((a, b) => b.created_at - a.created_at)
    .slice(0, filter.limit ?? 200);

interface Device {
  /** The relay's stored wraps, which every start backfills. */
  readonly stored: Array<NostrToolsEvent>;
  readonly cursorStore: Layer.Layer<InboxCursorStore>;
  readonly handledStore: Layer.Layer<HandledWrapStore> | null;
}

const device = (
  handledStore: Layer.Layer<HandledWrapStore> | null = null,
): Device => {
  let cursor: UnixSeconds | null = null;
  return {
    stored: [],
    handledStore,
    cursorStore: Layer.succeed(InboxCursorStore, {
      load: Effect.sync(() => cursor),
      save: (next) =>
        Effect.sync(() => {
          cursor = next;
        }),
    }),
  };
};

const cursorOf = (on: Device) =>
  Effect.runPromise(
    Effect.flatMap(InboxCursorStore, (cursors) => cursors.load).pipe(
      Effect.provide(on.cursorStore),
    ),
  );

/**
 * One app start: opens the inbox, hands every delivered event to `consume`
 * until the relay's stored wraps were walked, then closes the inbox. Returns
 * the delivered events.
 */
const start = (
  on: Device,
  consume: (delivered: DeliveredInboxEvent) => Effect.Effect<void>,
): Promise<Array<DeliveredInboxEvent>> => {
  const fake = new FakeRelay();
  const collected: Array<DeliveredInboxEvent> = [];
  let walked = false;
  return Effect.gen(function* () {
    const inbox = yield* WrapInbox;
    const feed = yield* inbox.open({
      since: FIRST_START_SINCE,
      resubscribeDelay: Duration.millis(10),
    });
    yield* Effect.forkScoped(
      Stream.runForEach(feed.events, (delivered) =>
        Effect.andThen(
          Effect.sync(() => collected.push(delivered)),
          consume(delivered),
        ),
      ),
    );
    yield* eventually(() => fake.subscriptions.length === 1);
    fake.eose();
    yield* eventually(() => walked);
    yield* Effect.sleep(Duration.millis(100));
  }).pipe(
    Effect.scoped,
    Effect.provide(
      WrapInbox.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            LinkstrIdentity.fromSecretKey(alice.secretKey),
            RelayPolicy.fixed({ readRelays: [relay], writeRelays: [] }),
            Layer.succeed(NostrTransport, {
              ...makeRelayPoolTransport(poolFor(new Map([[relay, fake]]))),
              fetch: (_relay, filter) =>
                Effect.sync(() => {
                  const page = storedPage(on.stored, filter);
                  if (page.length === 0) walked = true;
                  return page;
                }),
            }),
            on.cursorStore,
            on.handledStore ?? Layer.empty,
          ),
        ),
      ),
    ),
    Effect.runPromise,
    (done) => done.then(() => collected),
  );
};

const ack = (delivered: DeliveredInboxEvent) => delivered.ack;
const ackForNow = (delivered: DeliveredInboxEvent) => delivered.ackForNow;
const neverAck = () => Effect.void;
const wrapIdsOf = (collected: ReadonlyArray<DeliveredInboxEvent>) =>
  collected.map(({ wrapId }) => wrapId);

describe("WrapInbox with a HandledWrapStore", () => {
  it("skips the wraps an earlier start handled and delivers only the new one", async () => {
    const phone = device(recordingStore());
    phone.stored.push(chatWrap("one"), chatWrap("two"), chatWrap("three"));

    expect(await start(phone, ack)).toHaveLength(3);

    const fresh = chatWrap("four");
    phone.stored.push(fresh);
    expect(wrapIdsOf(await start(phone, ack))).toEqual([fresh.id]);
  });

  it.each([
    ["was never acked, as when its handler threw", neverAck],
    ["was acked for now", ackForNow],
  ])(
    "delivers a wrap again on the next start when it %s",
    async (_case, consume) => {
      const phone = device(recordingStore());
      const wrap = chatWrap("retry me");
      phone.stored.push(wrap);

      await start(phone, consume);

      expect(wrapIdsOf(await start(phone, ack))).toEqual([wrap.id]);
    },
  );

  it("never lets a copy with a forged signature mark the honest wrap handled", async () => {
    const phone = device(recordingStore());
    const honest = chatWrap("honest");
    phone.stored.push(asReceived({ ...honest, sig: "00".repeat(64) }));

    const first = await start(phone, ack);
    expect(first[0]?.event).toEqual(
      expect.objectContaining({ _tag: "WrapDropped", reason: "invalid-wrap" }),
    );

    phone.stored.splice(0, 1, honest);
    const second = await start(phone, ack);
    expect(second.map(({ event }) => event._tag)).toEqual([
      "ChatMessageReceived",
    ]);
  });

  it("delivers a rumor the codecs drop again on every start, since a later version may decode it", async () => {
    const phone = device(recordingStore());
    phone.stored.push(
      wrapRumorFor(chatRumor("{}", 30_078), bob.secretKey, alice.pubkey),
    );

    await start(phone, ack);
    const second = await start(phone, ack);

    expect(second[0]?.event).toEqual(
      expect.objectContaining({
        _tag: "WrapDropped",
        reason: "unsupported-kind",
      }),
    );
  });
});

describe("WrapInbox without a HandledWrapStore", () => {
  it("moves the cursor on ackForNow exactly as on ack, and delivers every wrap on every start", async () => {
    const forNow = device();
    const acked = device();
    const wraps = [chatWrap("one"), chatWrap("two")];
    forNow.stored.push(...wraps);
    acked.stored.push(...wraps);

    await start(forNow, ackForNow);
    await start(acked, ack);
    const again = await start(forNow, ackForNow);

    expect(await cursorOf(forNow)).toBe(await cursorOf(acked));
    expect(again).toHaveLength(2);
  });
});
