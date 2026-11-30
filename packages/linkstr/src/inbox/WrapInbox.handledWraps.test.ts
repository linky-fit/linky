import { Duration, Effect, Layer, Stream } from "effect";
import { finalizeEvent, generateSecretKey, getEventHash } from "nostr-tools";
import type { Event as NostrToolsEvent, Filter } from "nostr-tools";
import { encrypt, getConversationKey } from "nostr-tools/nip44";
import { createSeal } from "nostr-tools/nip59";
import { RelayUrl, UnixSeconds, WrapId } from "../domain/primitives";
import type { Pubkey } from "../domain/primitives";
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
import { NIP59_BACKDATE_MARGIN_SECONDS, WrapInbox } from "./WrapInbox";
import type { DeliveredInboxEvent } from "./WrapInbox";

const unwraps = vi.hoisted(() => ({ count: 0 }));

/** Counts unwraps: each one is the two NIP-44 decryptions of the wrap and its seal. */
vi.mock("../internal/giftWrap", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../internal/giftWrap")>();
  return {
    ...actual,
    unwrapToRumor: (...args: Parameters<typeof actual.unwrapToRumor>) => {
      unwraps.count++;
      return actual.unwrapToRumor(...args);
    },
  };
});

const alice = makeIdentity();
const bob = makeIdentity();
const carol = makeIdentity();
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

/** A wrap tagged for alice at `createdAt`, encrypted to `sealedFor`. */
const wrapAt = (
  createdAt: number,
  sealedFor: Pubkey = alice.pubkey,
): NostrToolsEvent => {
  const seal = createSeal(chatRumor("dated"), bob.secretKey, sealedFor);
  const ephemeral = generateSecretKey();
  return finalizeEvent(
    {
      kind: 1059,
      created_at: createdAt,
      tags: [["p", alice.pubkey]],
      content: encrypt(
        JSON.stringify(seal),
        getConversationKey(ephemeral, sealedFor),
      ),
    },
    ephemeral,
  );
};

/** A plain copy, without the verified mark nostr-tools caches on events it signed. */
const asReceived = (event: NostrToolsEvent): NostrToolsEvent =>
  JSON.parse(JSON.stringify(event));

/** A store kept across starts, as a device keeps it across restarts. */
const recordingStore = () => {
  const dated = new Map<WrapId, UnixSeconds>();
  const forgotBefore: Array<UnixSeconds> = [];
  const service: HandledWrapStoreService = {
    has: (wrapId) => Effect.sync(() => dated.has(wrapId)),
    record: (wrapId, createdAt) =>
      Effect.sync(() => {
        dated.set(wrapId, createdAt);
      }),
    forgetBefore: (since) =>
      Effect.sync(() => {
        forgotBefore.push(since);
        for (const [wrapId, createdAt] of dated)
          if (createdAt < since) dated.delete(wrapId);
      }),
  };
  return {
    dated,
    forgotBefore,
    layer: Layer.succeed(HandledWrapStore, service),
  };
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
  /** Every live filter and backfill page the starts asked the relay for. */
  readonly requested: Array<Filter>;
}

const device = (
  handledStore: Layer.Layer<HandledWrapStore> | null = null,
): Device => {
  let cursor: UnixSeconds | null = null;
  return {
    stored: [],
    requested: [],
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
 * the delivered events and the unwraps the start performed.
 */
const start = (
  on: Device,
  consume: (delivered: DeliveredInboxEvent) => Effect.Effect<void>,
) => {
  unwraps.count = 0;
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
    on.requested.push(...(fake.subscriptions[0]?.filters ?? []));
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
                  on.requested.push(filter);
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
    (done) => done.then(() => ({ collected, unwraps: unwraps.count })),
  );
};

const ack = (delivered: DeliveredInboxEvent) => delivered.ack;
const ackForNow = (delivered: DeliveredInboxEvent) => delivered.ackForNow;
const neverAck = () => Effect.void;
const wrapIdsOf = (collected: ReadonlyArray<DeliveredInboxEvent>) =>
  collected.map(({ wrapId }) => wrapId);

describe("WrapInbox with a HandledWrapStore", () => {
  it("skips the wraps an earlier start handled without decrypting them, and unwraps only the new one", async () => {
    const phone = device(recordingStore().layer);
    phone.stored.push(chatWrap("one"), chatWrap("two"), chatWrap("three"));

    const first = await start(phone, ack);
    expect(first.collected).toHaveLength(3);
    expect(first.unwraps).toBe(3);

    const fresh = chatWrap("four");
    phone.stored.push(fresh);
    const second = await start(phone, ack);
    expect(wrapIdsOf(second.collected)).toEqual([fresh.id]);
    expect(second.unwraps).toBe(1);
  });

  it("asks the relay for the same subscription and backfill pages as without a store", async () => {
    const withStore = device(recordingStore().layer);
    const withoutStore = device();
    const wraps = [chatWrap("one"), chatWrap("two")];
    withStore.stored.push(...wraps);
    withoutStore.stored.push(...wraps);

    for (const on of [withStore, withoutStore]) {
      await start(on, ack);
      await start(on, ack);
    }

    expect(withStore.requested).toEqual(withoutStore.requested);
  });

  it.each([
    ["was never acked, as when its handler threw", neverAck],
    ["was acked for now", ackForNow],
  ])(
    "unwraps a wrap again on the next start when it %s",
    async (_case, consume) => {
      const phone = device(recordingStore().layer);
      const wrap = chatWrap("retry me");
      phone.stored.push(wrap);

      await start(phone, consume);
      const second = await start(phone, ack);

      expect(wrapIdsOf(second.collected)).toEqual([wrap.id]);
      expect(second.unwraps).toBe(1);
    },
  );

  it("unwraps again every wrap a start stopped in the middle of its backfill left unacked", async () => {
    const phone = device(recordingStore().layer);
    phone.stored.push(chatWrap("one"), chatWrap("two"), chatWrap("three"));
    let handled = 0;
    const stopAfterFirst = (delivered: DeliveredInboxEvent) =>
      handled++ === 0 ? delivered.ack : Effect.interrupt;

    const first = await start(phone, stopAfterFirst);
    const second = await start(phone, ack);

    const firstAcked = first.collected[0]?.wrapId;
    expect(firstAcked).toBeDefined();
    expect(wrapIdsOf(second.collected).sort()).toEqual(
      phone.stored
        .map(({ id }) => id)
        .filter((id) => id !== firstAcked)
        .sort(),
    );
  });

  it("does not decrypt again a wrap alice's key cannot open", async () => {
    const phone = device(recordingStore().layer);
    phone.stored.push(wrapAt(nowSec() - 60, carol.pubkey));

    const first = await start(phone, ack);
    expect(first.collected[0]?.event).toEqual(
      expect.objectContaining({ _tag: "WrapDropped", reason: "unwrap-failed" }),
    );
    expect(first.unwraps).toBe(1);

    const second = await start(phone, ack);
    expect(second.collected).toEqual([]);
    expect(second.unwraps).toBe(0);
  });

  it("never lets a copy with a forged signature mark the honest wrap handled", async () => {
    const phone = device(recordingStore().layer);
    const honest = chatWrap("honest");
    phone.stored.push(asReceived({ ...honest, sig: "00".repeat(64) }));

    const first = await start(phone, ack);
    expect(first.collected[0]?.event).toEqual(
      expect.objectContaining({ _tag: "WrapDropped", reason: "invalid-wrap" }),
    );

    phone.stored.splice(0, 1, honest);
    const second = await start(phone, ack);
    expect(second.collected.map(({ event }) => event._tag)).toEqual([
      "ChatMessageReceived",
    ]);
  });

  it("delivers a rumor the codecs drop again on every start, since a later version may decode it", async () => {
    const phone = device(recordingStore().layer);
    phone.stored.push(
      wrapRumorFor(chatRumor("{}", 30_078), bob.secretKey, alice.pubkey),
    );

    await start(phone, ack);
    const second = await start(phone, ack);

    expect(second.collected[0]?.event).toEqual(
      expect.objectContaining({
        _tag: "WrapDropped",
        reason: "unsupported-kind",
      }),
    );
  });

  it("skips what an earlier open of the same runtime handled, as on a return from the background", async () => {
    const runtimeStore = Effect.runSync(
      Effect.provide(
        Effect.map(HandledWrapStore, (store) => store),
        HandledWrapStore.inMemory,
      ),
    );
    const phone = device(Layer.succeed(HandledWrapStore, runtimeStore));
    phone.stored.push(chatWrap("one"), chatWrap("two"));

    await start(phone, ack);
    const reopened = await start(phone, ack);

    expect(reopened.collected).toEqual([]);
    expect(reopened.unwraps).toBe(0);
  });

  it("forgets on open the wraps dated before the backfill start and keeps the later ones", async () => {
    const store = recordingStore();
    const phone = device(store.layer);
    const cursor = UnixSeconds.make(nowSec() - 600);
    await Effect.runPromise(
      Effect.flatMap(InboxCursorStore, (cursors) => cursors.save(cursor)).pipe(
        Effect.provide(phone.cursorStore),
      ),
    );
    const since = UnixSeconds.make(cursor - NIP59_BACKDATE_MARGIN_SECONDS);
    const outOfReach = WrapId.make("aa".repeat(32));
    const inReach = WrapId.make("bb".repeat(32));
    store.dated.set(outOfReach, UnixSeconds.make(since - 1));
    store.dated.set(inReach, since);

    await start(phone, ack);

    expect(store.forgotBefore).toEqual([since]);
    expect([...store.dated.keys()]).toEqual([inReach]);
  });

  it("dates a wrap from the future at now, so it is forgotten once the backfill passes now", async () => {
    const store = recordingStore();
    const phone = device(store.layer);
    const ahead = wrapAt(nowSec() + 86_400);
    phone.stored.push(ahead);

    const before = nowSec();
    await start(phone, ack);

    const datedAt = store.dated.get(WrapId.make(ahead.id));
    expect(datedAt).toBeGreaterThanOrEqual(before);
    expect(datedAt).toBeLessThanOrEqual(nowSec());
  });

  it("counts only the first confirmation: an ack after ackForNow records nothing", async () => {
    const store = recordingStore();
    const phone = device(store.layer);
    phone.stored.push(chatWrap("once"));

    await start(phone, (delivered) =>
      Effect.andThen(delivered.ackForNow, delivered.ack),
    );

    expect(store.dated.size).toBe(0);
  });
});

describe("HandledWrapStore.inMemory", () => {
  it("forgets exactly the wraps dated before the given start", async () => {
    const at = (seconds: number) => UnixSeconds.make(1_800_000_000 + seconds);
    const ids = ["aa", "bb", "cc"].map((hex) => WrapId.make(hex.repeat(32)));
    const kept = await Effect.gen(function* () {
      const store = yield* HandledWrapStore;
      yield* Effect.forEach(ids, (wrapId, index) =>
        store.record(wrapId, at(index)),
      );
      yield* store.forgetBefore(at(1));
      return yield* Effect.forEach(ids, store.has);
    }).pipe(Effect.provide(HandledWrapStore.inMemory), Effect.runPromise);

    expect(kept).toEqual([false, true, true]);
  });
});

describe("WrapInbox without a HandledWrapStore", () => {
  it("moves the cursor on ackForNow exactly as on ack, and unwraps every wrap on every start", async () => {
    const forNow = device();
    const acked = device();
    const wraps = [chatWrap("one"), chatWrap("two")];
    forNow.stored.push(...wraps);
    acked.stored.push(...wraps);

    await start(forNow, ackForNow);
    await start(acked, ack);
    const again = await start(forNow, ackForNow);

    expect(await cursorOf(forNow)).toBe(await cursorOf(acked));
    expect(again.collected).toHaveLength(2);
    expect(again.unwraps).toBe(2);
  });
});
