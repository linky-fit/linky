import { Effect, Layer, Stream } from "effect";
import { getEventHash } from "nostr-tools";
import { RelayUrl, UnixSeconds } from "./domain/primitives";
import { runLinkstr } from "./headless";
import { InboxCursorStore } from "./inbox/InboxCursorStore";
import { NIP59_BACKDATE_MARGIN_SECONDS, WrapInbox } from "./inbox/WrapInbox";
import { wrapRumorFor } from "./internal/giftWrap";
import { Rumor } from "./internal/nostrEvent";
import type { NostrTags } from "./internal/nostrEvent";
import {
  makeRelayPoolTransport,
  NostrTransport,
} from "./services/NostrTransport";
import {
  eventually,
  FakeRelay,
  makeIdentity,
  poolFor,
  stubStorage,
} from "./testing";

const alice = makeIdentity();
const bob = makeIdentity();

const relayA = RelayUrl.make("wss://relay-a.test");

const chatWrap = () => {
  const fields = {
    pubkey: bob.pubkey,
    created_at: UnixSeconds.make(1_754_000_000),
    kind: 14,
    tags: [["p", alice.pubkey]] satisfies NostrTags,
    content: "hello",
  };
  const rumor = new Rumor({ ...fields, id: getEventHash(fields) });
  return wrapRumorFor(rumor, bob.secretKey, alice.pubkey);
};

describe("runLinkstr", () => {
  it("checkpoints a received wrap and resumes the next run from the supplied store", async () => {
    const storage = stubStorage();
    const fake = new FakeRelay();
    const wrap = chatWrap();
    const since = UnixSeconds.make(wrap.created_at - 3600);
    const config = {
      secretKey: alice.secretKey,
      readRelays: [relayA],
      inboxCursorStore: InboxCursorStore.fromStringStorage(storage, "cursor"),
      transport: Layer.succeed(
        NostrTransport,
        makeRelayPoolTransport(poolFor(new Map([[relayA, fake]]))),
      ),
    };

    const received = await runLinkstr(
      config,
      Effect.scoped(
        Effect.gen(function* () {
          const inbox = yield* WrapInbox;
          const feed = yield* inbox.open({ since });
          yield* eventually(() => fake.subscriptions.length === 1);
          fake.eose();
          yield* eventually(() => fake.subscriptions.length === 2);
          fake.eose();
          fake.emit(wrap);
          return yield* Stream.runCollect(
            Stream.take(
              Stream.tap(feed.events, ({ ack }) => ack),
              1,
            ),
          );
        }),
      ),
    );

    expect(Array.from(received)[0]?.event._tag).toBe("ChatMessageReceived");
    expect(storage.getItem("cursor")).toBe(String(wrap.created_at));
    expect(fake.subscriptions[0]?.filters[0]?.since).toBe(
      since - NIP59_BACKDATE_MARGIN_SECONDS,
    );
    expect(fake.subscriptions[0]?.closed).toBe(true);

    await runLinkstr(
      config,
      Effect.scoped(
        Effect.gen(function* () {
          const inbox = yield* WrapInbox;
          yield* inbox.open({ since });
          yield* eventually(() => fake.subscriptions.length === 3);
        }),
      ),
    );

    expect(fake.subscriptions[2]?.filters[0]?.since).toBe(
      wrap.created_at - NIP59_BACKDATE_MARGIN_SECONDS,
    );
    expect(fake.subscriptions[2]?.closed).toBe(true);
  });
});
