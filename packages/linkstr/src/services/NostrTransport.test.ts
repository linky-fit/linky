import { Duration, Effect, Exit, Fiber } from "effect";
import { generateSecretKey, getEventHash, getPublicKey } from "nostr-tools";
import {
  NostrSecretKey,
  Pubkey,
  RelayUrl,
  UnixSeconds,
} from "../domain/primitives";
import { wrapRumorFor } from "../internal/giftWrap";
import { Rumor } from "../internal/nostrEvent";
import { eventually } from "../testing";
import { makeRelayPoolTransport } from "./NostrTransport";
import type { RelayPool, RelaySubscriptionParams } from "./NostrTransport";

const secretKey = NostrSecretKey.make(generateSecretKey());
const pubkey = Pubkey.make(getPublicKey(secretKey));

const rumorFields = {
  pubkey,
  created_at: UnixSeconds.make(1_754_000_000),
  kind: 7,
  tags: [["p", pubkey]],
  content: "👍",
};
const event = wrapRumorFor(
  new Rumor({ ...rumorFields, id: getEventHash(rumorFields) }),
  secretKey,
  pubkey,
);

const laterFields = { ...rumorFields, content: "🔥" };
const laterEvent = wrapRumorFor(
  new Rumor({ ...laterFields, id: getEventHash(laterFields) }),
  secretKey,
  pubkey,
);

const relayOk = RelayUrl.make("wss://ok.test");
const relayRejecting = RelayUrl.make("wss://rejecting.test");
const relayDown = RelayUrl.make("wss://down.test");
const relayHanging = RelayUrl.make("wss://hanging.test");

const subscribeUnsupported = (): never => {
  throw new Error("subscribe not under test");
};

const fakePool: RelayPool = {
  ensureRelay: async (url) => {
    if (url === relayDown) throw new Error("connection refused");
    return {
      publish: (published) => {
        expect(published.id).toBe(event.id);
        if (url === relayRejecting) {
          return Promise.reject(new Error("blocked: no active subscription"));
        }
        if (url === relayHanging) return new Promise(() => {});
        return Promise.resolve("stored");
      },
      subscribe: subscribeUnsupported,
    };
  },
};

const transport = makeRelayPoolTransport(fakePool, {
  publishTimeout: Duration.millis(100),
});

describe("makeRelayPoolTransport", () => {
  it("reports acceptance, rejection, connection failure and timeout per relay", async () => {
    const results = await Effect.runPromise(
      transport.publish(
        [relayOk, relayRejecting, relayDown, relayHanging],
        event,
      ),
    );

    expect(results).toEqual([
      expect.objectContaining({
        relay: relayOk,
        accepted: true,
        detail: "stored",
      }),
      expect.objectContaining({
        relay: relayRejecting,
        accepted: false,
        detail: "Error: blocked: no active subscription",
      }),
      expect.objectContaining({
        relay: relayDown,
        accepted: false,
        detail: "Error: connection refused",
      }),
      expect.objectContaining({
        relay: relayHanging,
        accepted: false,
        detail: "publish timed out",
      }),
    ]);
  });
});

describe("makeRelayPoolTransport connect", () => {
  it("is true once one relay connects and false when none can", async () => {
    expect(
      await Effect.runPromise(transport.connect!([relayDown, relayOk])),
    ).toBe(true);
    expect(await Effect.runPromise(transport.connect!([relayDown]))).toBe(
      false,
    );
  });
});

describe("makeRelayPoolTransport publishing one event twice", () => {
  it("accepts both publishes although the relay answers only the latest", async () => {
    // Like nostr-tools: a pending publish per event id; a second one replaces the first.
    const waiting = new Map<string, (reason: string) => void>();
    let sent = 0;
    const pool: RelayPool = {
      ensureRelay: async () => ({
        publish: (published) => {
          sent += 1;
          return new Promise<string>((resolve) => {
            waiting.set(published.id, resolve);
          });
        },
        subscribe: subscribeUnsupported,
      }),
    };
    const results = await Effect.runPromise(
      Effect.gen(function* () {
        const publishing = makeRelayPoolTransport(pool, {
          publishTimeout: Duration.millis(500),
        });
        const first = yield* Effect.forkChild(
          publishing.publish([relayOk], event),
        );
        const second = yield* Effect.forkChild(
          publishing.publish([relayOk], event),
        );
        yield* eventually(() => waiting.has(event.id));
        waiting.get(event.id)?.("");
        return [yield* Fiber.join(first), yield* Fiber.join(second)];
      }),
    );

    expect(sent).toBe(1);
    expect(results.flat().map(({ accepted }) => accepted)).toEqual([
      true,
      true,
    ]);
  });
});

interface FakeSubscription {
  readonly params: RelaySubscriptionParams;
  closedByClient: boolean;
}

const makeSubscribingPool = (): {
  pool: RelayPool;
  subscriptions: Array<FakeSubscription>;
} => {
  const subscriptions: Array<FakeSubscription> = [];
  const pool: RelayPool = {
    ensureRelay: async (url) => {
      if (url === relayDown) throw new Error("connection refused");
      return {
        publish: () => Promise.resolve("stored"),
        subscribe: (_filters, params) => {
          const subscription: FakeSubscription = {
            params,
            closedByClient: false,
          };
          subscriptions.push(subscription);
          return {
            close: () => {
              subscription.closedByClient = true;
            },
          };
        },
      };
    },
  };
  return { pool, subscriptions };
};

describe("makeRelayPoolTransport subscribe", () => {
  it("delivers events until the relay closes, then resolves with the reason", async () => {
    const { pool, subscriptions } = makeSubscribingPool();
    const received: Array<string> = [];

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          makeRelayPoolTransport(pool).subscribe(
            relayOk,
            [{ kinds: [1059] }],
            (incoming) => {
              received.push(incoming.id);
            },
          ),
        );
        yield* eventually(() => subscriptions.length === 1);
        const [subscription] = subscriptions;
        if (subscription === undefined) throw new Error("never subscribed");
        subscription.params.onevent(event);
        subscription.params.onclose?.("relay says bye");
        return yield* Fiber.join(fiber);
      }),
    );

    expect(received).toEqual([event.id]);
    expect(result).toBe("relay says bye");
  });

  it("fails with RelayUnreachable when the relay cannot be reached", async () => {
    const { pool } = makeSubscribingPool();

    const exit = await Effect.runPromiseExit(
      makeRelayPoolTransport(pool).subscribe(
        relayDown,
        [{ kinds: [1059] }],
        () => {
          throw new Error("no events from an unreachable relay");
        },
      ),
    );

    expect(exit).toEqual(
      Exit.fail(
        expect.objectContaining({
          _tag: "RelayUnreachable",
          relay: relayDown,
          detail: "Error: connection refused",
        }),
      ),
    );
  });

  it("re-sends a REQ the relay dropped and replays its stored events once", async () => {
    const { pool, subscriptions } = makeSubscribingPool();
    const received: Array<string> = [];
    let eoses = 0;
    let resent = 0;

    const closedWhileRunning = await Effect.runPromise(
      Effect.gen(function* () {
        yield* Effect.forkChild(
          makeRelayPoolTransport(pool, {
            eoseTimeout: Duration.millis(100),
          }).subscribe(
            relayOk,
            [{ kinds: [0] }],
            (incoming) => {
              received.push(incoming.id);
            },
            {
              onEose: () => {
                eoses += 1;
              },
              onRequestResent: () => {
                resent += 1;
              },
            },
          ),
        );
        yield* eventually(() => subscriptions.length === 1);
        const [dropped] = subscriptions;
        dropped?.params.onevent(event);
        yield* eventually(() => subscriptions.length === 2);
        const answering = subscriptions[1];
        answering?.params.onevent(event);
        answering?.params.oneose?.();
        answering?.params.onevent(laterEvent);
        return subscriptions.map(({ closedByClient }) => closedByClient);
      }),
    );

    expect(received).toEqual([event.id, laterEvent.id]);
    expect(eoses).toBe(1);
    expect(resent).toBe(1);
    expect(closedWhileRunning).toEqual([true, false]);
  });

  it("signals EOSE at the deadline and keeps only the re-sent REQ open", async () => {
    const { pool, subscriptions } = makeSubscribingPool();
    let eoses = 0;

    const closedWhileRunning = await Effect.runPromise(
      Effect.gen(function* () {
        yield* Effect.forkChild(
          makeRelayPoolTransport(pool, {
            eoseTimeout: Duration.millis(50),
          }).subscribe(relayOk, [{ kinds: [0] }], () => {}, {
            onEose: () => {
              eoses += 1;
            },
          }),
        );
        yield* eventually(() => eoses === 1);
        subscriptions[1]?.params.oneose?.();
        return subscriptions.map(({ closedByClient }) => closedByClient);
      }),
    );

    expect(eoses).toBe(1);
    expect(closedWhileRunning).toEqual([true, false]);
  });

  it("closes the subscription when interrupted", async () => {
    const { pool, subscriptions } = makeSubscribingPool();

    await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          makeRelayPoolTransport(pool).subscribe(
            relayOk,
            [{ kinds: [1059] }],
            () => {},
          ),
        );
        yield* eventually(() => subscriptions.length === 1);
        yield* Fiber.interrupt(fiber);
      }),
    );

    expect(subscriptions).toHaveLength(1);
    expect(subscriptions[0]?.closedByClient).toBe(true);
  });
});

describe("makeRelayPoolTransport fetch", () => {
  it("collects until EOSE, then closes and resolves", async () => {
    const { pool, subscriptions } = makeSubscribingPool();

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          makeRelayPoolTransport(pool).fetch(relayOk, { kinds: [0] }),
        );
        yield* eventually(() => subscriptions.length === 1);
        const [subscription] = subscriptions;
        if (subscription === undefined) throw new Error("never subscribed");
        subscription.params.onevent(event);
        subscription.params.oneose?.();
        return yield* Fiber.join(fiber);
      }),
    );

    expect(result.map((received) => received.id)).toEqual([event.id]);
    expect(subscriptions[0]?.closedByClient).toBe(true);
  });

  it("resolves with what was collected when EOSE never arrives", async () => {
    const { pool, subscriptions } = makeSubscribingPool();

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          makeRelayPoolTransport(pool, {
            eoseTimeout: Duration.millis(50),
          }).fetch(relayOk, { kinds: [0] }),
        );
        yield* eventually(() => subscriptions.length === 1);
        subscriptions[0]?.params.onevent(event);
        return yield* Fiber.join(fiber);
      }),
    );

    expect(result.map((received) => received.id)).toEqual([event.id]);
    expect(subscriptions[0]?.closedByClient).toBe(true);
  });

  it("re-sends a REQ the relay dropped and resolves with the answer", async () => {
    const { pool, subscriptions } = makeSubscribingPool();
    let resent = 0;

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          makeRelayPoolTransport(pool, {
            eoseTimeout: Duration.millis(100),
          }).fetch(
            relayOk,
            { kinds: [0] },
            {
              onRequestResent: () => {
                resent += 1;
              },
            },
          ),
        );
        yield* eventually(() => subscriptions.length === 1);
        // Like nostr-rs-relay aborting a query after its first rows.
        subscriptions[0]?.params.onevent(event);
        yield* eventually(() => subscriptions.length === 2);
        const answering = subscriptions[1];
        answering?.params.onevent(event);
        answering?.params.onevent(laterEvent);
        answering?.params.oneose?.();
        return yield* Fiber.join(fiber);
      }),
    );

    expect(result.map((received) => received.id)).toEqual([
      event.id,
      laterEvent.id,
    ]);
    expect(resent).toBe(1);
    expect(subscriptions.every(({ closedByClient }) => closedByClient)).toBe(
      true,
    );
  });

  it("resolves with the first REQ's late EOSE after re-sending it", async () => {
    const { pool, subscriptions } = makeSubscribingPool();

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          makeRelayPoolTransport(pool, {
            eoseTimeout: Duration.millis(100),
          }).fetch(relayOk, { kinds: [0] }),
        );
        yield* eventually(() => subscriptions.length === 2);
        const [slow] = subscriptions;
        slow?.params.onevent(event);
        slow?.params.oneose?.();
        return yield* Fiber.join(fiber);
      }),
    );

    expect(result.map((received) => received.id)).toEqual([event.id]);
    expect(subscriptions.every(({ closedByClient }) => closedByClient)).toBe(
      true,
    );
  });

  it("resolves empty when the relay answers EOSE with nothing", async () => {
    const { pool, subscriptions } = makeSubscribingPool();

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          makeRelayPoolTransport(pool).fetch(relayOk, { kinds: [0] }),
        );
        yield* eventually(() => subscriptions.length === 1);
        subscriptions[0]?.params.oneose?.();
        return yield* Fiber.join(fiber);
      }),
    );

    expect(result).toEqual([]);
  });

  it.each([
    ["stays silent", () => undefined, 2],
    [
      "closes the subscription",
      (params: RelaySubscriptionParams) =>
        params.onclose?.("auth-required: sign in"),
      1,
    ],
  ])(
    "fails with RelayUnreachable when the relay %s without EOSE or events",
    async (_case, misbehave, expectedRequests) => {
      const { pool, subscriptions } = makeSubscribingPool();

      const exit = await Effect.runPromiseExit(
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(
            makeRelayPoolTransport(pool, {
              eoseTimeout: Duration.millis(50),
            }).fetch(relayOk, { kinds: [0] }),
          );
          yield* eventually(() => subscriptions.length === 1);
          const [subscription] = subscriptions;
          if (subscription === undefined) throw new Error("never subscribed");
          misbehave(subscription.params);
          return yield* Fiber.join(fiber);
        }),
      );

      expect(exit).toEqual(
        Exit.fail(
          expect.objectContaining({ _tag: "RelayUnreachable", relay: relayOk }),
        ),
      );
      expect(subscriptions[0]?.params.eoseTimeout).toBeGreaterThan(50);
      expect(subscriptions).toHaveLength(expectedRequests);
    },
  );

  it("fails with RelayUnreachable when the relay cannot be reached", async () => {
    const { pool } = makeSubscribingPool();

    const exit = await Effect.runPromiseExit(
      makeRelayPoolTransport(pool).fetch(relayDown, { kinds: [0] }),
    );

    expect(exit).toEqual(
      Exit.fail(
        expect.objectContaining({
          _tag: "RelayUnreachable",
          relay: relayDown,
        }),
      ),
    );
  });
});

describe("loopback relay opt-in", () => {
  const local = RelayUrl.make("ws://localhost:7777");
  it("blocks publish, subscribe and fetch before opening a socket by default", async () => {
    let connected = false;
    const pool: RelayPool = {
      ensureRelay: async () => {
        connected = true;
        throw new Error("must not connect");
      },
    };
    const localTransport = makeRelayPoolTransport(pool);
    expect(
      (await Effect.runPromise(localTransport.publish([local], event)))[0]
        ?.accepted,
    ).toBe(false);
    expect(
      Exit.isFailure(
        await Effect.runPromiseExit(localTransport.fetch(local, {})),
      ),
    ).toBe(true);
    expect(
      Exit.isFailure(
        await Effect.runPromiseExit(
          localTransport.subscribe(local, [{}], () => {}),
        ),
      ),
    ).toBe(true);
    expect(connected).toBe(false);
  });
  it("permits loopback with explicit development opt-in", async () => {
    const localTransport = makeRelayPoolTransport(fakePool, {
      allowInsecureLocalhost: true,
    });
    expect(
      (await Effect.runPromise(localTransport.publish([local], event)))[0]
        ?.accepted,
    ).toBe(true);
  });
});
