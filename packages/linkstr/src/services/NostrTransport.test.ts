import { Duration, Effect, Exit } from "effect";
import { generateSecretKey, getEventHash, getPublicKey } from "nostr-tools";
import {
  NostrSecretKey,
  Pubkey,
  RelayUrl,
  UnixSeconds,
} from "../domain/primitives";
import { wrapRumorFor } from "../internal/giftWrap";
import { Rumor } from "../internal/nostrEvent";
import { eventually, FakeRelay, poolFor } from "../testing";
import {
  makeNostrTransportSimplePool,
  makeRelayPoolTransport,
  NostrTransport,
} from "./NostrTransport";
import type { RelayPool } from "./NostrTransport";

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
});

it("answers AUTH only on configured relays and retries once", async () => {
  const own = RelayUrl.make("wss://own.test"),
    other = RelayUrl.make("wss://other.test");
  const signed: string[] = [];
  const pool: RelayPool = {
    ensureRelay: async (url) => ({
      auth: async (sign) => {
        const proof = await sign({
          kind: 22242,
          content: "",
          created_at: 123,
          tags: [
            ["relay", url],
            ["challenge", "abc"],
          ],
        });
        signed.push(proof.pubkey);
        return "";
      },
      publish: async () => {
        if (url !== own || signed.length === 0)
          throw new Error("auth-required: challenge");
        return "";
      },
      subscribe: () => {
        throw new Error("unexpected");
      },
    }),
  };
  const transport = makeRelayPoolTransport(pool, {
    auth: { secretKey, relays: [own] },
  });
  const results = await Effect.runPromise(
    transport.publish([own, other], event),
  );
  expect(results.map((r) => r.accepted)).toEqual([true, false]);
  expect(signed).toEqual([pubkey]);
  expect(results[0]?.acceptedInMs).toEqual(expect.any(Number));
  expect(results[1]?.acceptedInMs).toBeUndefined();
});

it("reports a replay only on the relay's own EOSE, also after the timeout", async () => {
  const relay = RelayUrl.make("wss://slow.test");
  const fake = new FakeRelay();
  const transport = makeRelayPoolTransport(poolFor(new Map([[relay, fake]])), {
    eoseTimeout: Duration.millis(20),
  });
  const reported: string[] = [];
  await Effect.gen(function* () {
    yield* Effect.forkScoped(
      transport.subscribe(relay, [{ kinds: [0] }], () => {}, {
        onEose: () => reported.push("eose"),
        onReplayed: () => reported.push("replayed"),
      }),
    );
    yield* eventually(() => reported.length > 0);
    expect(reported).toEqual(["eose"]);
    fake.eose();
    expect(reported).toEqual(["eose", "replayed"]);
  }).pipe(Effect.scoped, Effect.runPromise);
});

const connectOnlyToDeadRelays = () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const sockets: SilentWebSocket[] = [];
  class SilentWebSocket extends EventTarget {
    onopen: (() => void) | null = null;
    onclose: ((event: Event) => void) | null = null;
    readonly url: string;
    constructor(url: string) {
      super();
      this.url = url;
      sockets.push(this);
      queueMicrotask(() => {
        this.onopen?.();
        this.dispatchEvent(new Event("open"));
      });
    }
    send(): void {}
    close(): void {}
  }
  vi.stubGlobal("WebSocket", SilentWebSocket);
  return sockets;
};

it("runs the waiting retries as soon as it closed a dead connection", async () => {
  connectOnlyToDeadRelays();
  let retriedAt: number | undefined;
  const start = Date.now();
  const retry = Effect.gen(function* () {
    const transport = yield* NostrTransport;
    yield* transport.subscribe(
      RelayUrl.make("wss://dead.test"),
      [{ kinds: [0] }],
      () => {},
    );
    yield* transport.woken ?? Effect.never;
    retriedAt = Date.now() - start;
  }).pipe(
    Effect.provide(
      makeNostrTransportSimplePool({ subscribeWakeups: () => () => {} }),
    ),
    Effect.runPromise,
  );
  await vi.advanceTimersByTimeAsync(65_000);
  expect(retriedAt).toBeLessThan(65_000);
  await retry;
});

it("never reports a replay that a dead connection cut short", async () => {
  connectOnlyToDeadRelays();
  const reported: string[] = [];
  const subscription = Effect.gen(function* () {
    const transport = yield* NostrTransport;
    return yield* transport.subscribe(
      RelayUrl.make("wss://dead.test"),
      [{ kinds: [0] }],
      () => {},
      {
        onEose: () => reported.push("eose"),
        onReplayed: () => reported.push("replayed"),
      },
    );
  }).pipe(
    Effect.provide(
      makeNostrTransportSimplePool({ subscribeWakeups: () => () => {} }),
    ),
    Effect.runPromise,
  );
  await vi.advanceTimersByTimeAsync(65_000);
  await expect(subscription).resolves.toBe("relay connection closed by us");
  // nostr-tools makes up an EOSE for the closed subscription ten minutes later.
  await vi.advanceTimersByTimeAsync(11 * 60_000);
  expect(reported).toEqual(["eose"]);
});

it("notices that the connection which replaced a dropped one died", async () => {
  const sockets = connectOnlyToDeadRelays();
  const reasons = Effect.gen(function* () {
    const transport = yield* NostrTransport;
    const subscribe = transport.subscribe(
      RelayUrl.make("wss://dead.test"),
      [{ kinds: [0] }],
      () => {},
    );
    return [yield* subscribe, yield* subscribe];
  }).pipe(
    Effect.provide(
      makeNostrTransportSimplePool({ subscribeWakeups: () => () => {} }),
    ),
    Effect.runPromise,
  );
  await vi.advanceTimersByTimeAsync(1_000);
  sockets[0]?.onclose?.(new Event("close"));
  await vi.advanceTimersByTimeAsync(65_000);
  await expect(reasons).resolves.toEqual([
    "relay connection closed",
    "relay connection closed by us",
  ]);
  expect(sockets).toHaveLength(2);
});
