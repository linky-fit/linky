import { Duration, Effect, Layer, Stream } from "effect";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools";
import type { Event as NostrToolsEvent } from "nostr-tools";
import { Pubkey, RelayUrl } from "../domain/primitives";
import {
  makeRelayPoolTransport,
  NostrTransport,
} from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";
import { eventually, FakeRelay, poolFor } from "../testing";
import type { DeliveredPushWrap } from "./PushInbox";
import { PushInbox } from "./PushInbox";

const secretKey = generateSecretKey();
const recipient = Pubkey.make(getPublicKey(generateSecretKey()));

const pushWrap = (content: string): NostrToolsEvent =>
  finalizeEvent(
    {
      kind: 1059,
      created_at: Math.floor(Date.now() / 1000),
      content,
      tags: [
        ["p", recipient, "wss://hint.test"],
        ["linky", "push"],
      ],
    },
    secretKey,
  );

describe("PushInbox", () => {
  it("validates, phases and dedupes only live push wraps across relays", async () => {
    const relayA = RelayUrl.make("wss://relay-a.test");
    const relayB = RelayUrl.make("wss://relay-b.test");
    const fakeA = new FakeRelay();
    const fakeB = new FakeRelay();
    const pool = poolFor(
      new Map([
        [relayA, fakeA],
        [relayB, fakeB],
      ]),
    );
    const layer = PushInbox.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          RelayPolicy.fixed({ readRelays: [relayA, relayB], writeRelays: [] }),
          Layer.succeed(NostrTransport, makeRelayPoolTransport(pool)),
        ),
      ),
    );

    await Effect.gen(function* () {
      const inbox = yield* PushInbox;
      const events = yield* inbox.open({
        recipients: Stream.make([recipient]),
        lookback: Duration.days(3),
        resubscribeDelay: Duration.millis(10),
      });
      const collected: Array<DeliveredPushWrap> = [];
      yield* Effect.forkScoped(
        Stream.runForEach(events, (event) =>
          Effect.sync(() => collected.push(event)),
        ),
      );
      yield* eventually(
        () =>
          fakeA.subscriptions.length === 1 && fakeB.subscriptions.length === 1,
      );

      const filter = fakeA.subscriptions[0]?.filters[0];
      expect(filter?.kinds).toEqual([1059]);
      expect(filter?.["#p"]).toEqual([recipient]);

      const historical = pushWrap("historical");
      fakeA.emit(historical);
      yield* eventually(() => collected.length === 1);
      fakeB.emit(historical);
      yield* eventually(() => collected.length === 2);
      expect(collected.map(({ delivery }) => delivery)).toEqual([
        "backfill",
        "backfill",
      ]);

      fakeB.eose();
      fakeB.emit(historical);
      yield* eventually(() => collected.length === 3);
      expect(collected[2]?.delivery).toBe("live");

      fakeA.eose();
      const duplicatedLive = pushWrap("duplicated live");
      fakeA.emit(duplicatedLive);
      fakeB.emit(duplicatedLive);
      yield* eventually(() => collected.length === 4);
      yield* Effect.sleep(Duration.millis(10));
      expect(collected).toHaveLength(4);
      expect(collected[3]?.wrap.wrapId).toBe(duplicatedLive.id);

      const live = pushWrap("live");
      fakeA.emit({ ...live, content: "tampered" });
      fakeB.emit(live);
      yield* eventually(() => collected.length === 5);
      expect(collected[4]).toEqual({
        delivery: "live",
        wrap: {
          wrapId: live.id,
          recipient,
          createdAt: live.created_at,
        },
      });
    }).pipe(Effect.scoped, Effect.provide(layer), Effect.runPromise);
  });
});
