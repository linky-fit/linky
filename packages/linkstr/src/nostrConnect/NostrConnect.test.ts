import { Effect, Exit, Fiber, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";
import { authTemplate, createNonce } from "@linky-fit/linkauth";
import { finalizeEvent, verifyEvent } from "nostr-tools";
import type { Event as NostrToolsEvent, Filter } from "nostr-tools";
import { decrypt, encrypt, getConversationKey } from "nostr-tools/nip44";
import { RelayUrl } from "../domain/primitives";
import { SignedPlainEvent } from "../internal/nostrEvent";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import { NostrTransport, RelayPublishResult } from "../services/NostrTransport";
import { makeIdentity } from "../testing";
import { NostrConnect } from "./NostrConnect";
import { NostrConnectRequest } from "./domain";

const me = makeIdentity();
const relays = [
  RelayUrl.make("wss://relay-a.test"),
  RelayUrl.make("wss://relay-b.test"),
] as const;
const START_MILLIS = 1_760_000_000_000;

const SignerReply = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.String,
    result: Schema.optional(Schema.String),
    error: Schema.optional(Schema.String),
  }),
);
type SignerReply = typeof SignerReply.Type;
const decodeReply = Schema.decodeUnknownSync(SignerReply);
const decodeSignedEvent = Schema.decodeUnknownSync(
  Schema.fromJsonString(SignedPlainEvent),
);

/** The website's side of the handshake, speaking through a fake transport. */
class FakeSite {
  readonly client = makeIdentity();
  readonly replies: Array<SignerReply> = [];
  readonly subscriptions: Array<{
    filters: ReadonlyArray<Filter>;
    closed: boolean;
  }> = [];
  private readonly listeners: Array<(event: NostrToolsEvent) => void> = [];
  private readonly key = getConversationKey(this.client.secretKey, me.pubkey);

  private readonly onReply: (site: FakeSite, reply: SignerReply) => void;

  constructor(onReply: (site: FakeSite, reply: SignerReply) => void) {
    this.onReply = onReply;
  }

  readonly request = (fields: { perms?: Array<string> } = {}) =>
    new NostrConnectRequest({
      clientPubkey: this.client.pubkey,
      relays: [...relays],
      secret: "s3cret",
      perms: fields.perms ?? ["sign_event:24139"],
      name: "PEAU·RLA",
      url: "https://peaurla.test/login",
      image: null,
    });

  /** Every relay forwards the request, as real relays would. */
  readonly send = (rpc: {
    id: string;
    method: string;
    params: ReadonlyArray<string>;
  }) => {
    const event = finalizeEvent(
      {
        kind: 24133,
        tags: [["p", me.pubkey]],
        content: encrypt(JSON.stringify(rpc), this.key),
        created_at: Math.floor(START_MILLIS / 1000),
      },
      this.client.secretKey,
    );
    for (const listener of this.listeners) listener(event);
  };

  readonly layer = Layer.succeed(NostrTransport, {
    publish: (targets, event) =>
      Effect.sync(() => {
        expect(event.kind).toBe(24133);
        expect(event.pubkey).toBe(me.pubkey);
        expect(event.tags).toEqual([["p", this.client.pubkey]]);
        const reply = decodeReply(decrypt(event.content, this.key));
        this.replies.push(reply);
        this.onReply(this, reply);
        return targets.map(
          (relay) =>
            new RelayPublishResult({
              relay,
              accepted: true,
              detail: null,
            }),
        );
      }),
    subscribe: (_relay, filters, onEvent, options) =>
      Effect.callback<never>(() => {
        const subscription = { filters, closed: false };
        this.subscriptions.push(subscription);
        this.listeners.push((event) => {
          if (!subscription.closed) onEvent(event);
        });
        options?.onEose?.();
        return Effect.sync(() => {
          subscription.closed = true;
        });
      }),
    fetch: () => Effect.die("fetch not under test"),
  });
}

const loginTemplate = () =>
  JSON.stringify(
    authTemplate({ audience: "https://peaurla.test", nonce: createNonce() }),
  );

const noteTemplate = JSON.stringify({ kind: 1, content: "hi", tags: [] });

const isAck = (reply: SignerReply) => reply.result === "s3cret";

const forkLogin = (site: FakeSite, request = site.request()) =>
  Effect.flatMap(NostrConnect, (connect) => connect.login(request)).pipe(
    Effect.provide(
      NostrConnect.layer.pipe(
        Layer.provide(
          Layer.merge(LinkstrIdentity.fromSecretKey(me.secretKey), site.layer),
        ),
      ),
    ),
    Effect.forkChild,
  );

const runTest = <A, E>(program: Effect.Effect<A, E>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(START_MILLIS);
      return yield* program;
    }).pipe(Effect.provide(TestClock.layer())),
  );

describe("NostrConnect.login", () => {
  it("acks, signs the site's login and disconnects", () =>
    runTest(
      Effect.gen(function* () {
        const site = new FakeSite((site, reply) => {
          if (isAck(reply)) {
            site.send({
              id: "sign-1",
              method: "sign_event",
              params: [loginTemplate()],
            });
          }
        });
        const exit = yield* Fiber.await(yield* forkLogin(site));

        expect(exit).toEqual(
          Exit.succeed(
            expect.objectContaining({
              clientPubkey: site.client.pubkey,
              signedKind: 24139,
            }),
          ),
        );
        // The request arrived from both relays and was answered once.
        expect(site.replies).toHaveLength(2);
        const signed = site.replies[1];
        expect(signed?.id).toBe("sign-1");
        const event = decodeSignedEvent(signed?.result);
        expect(verifyEvent(event)).toBe(true);
        expect(event).toMatchObject({
          pubkey: me.pubkey,
          kind: 24139,
          created_at: START_MILLIS / 1000,
        });
        expect(site.subscriptions).toHaveLength(2);
        expect(site.subscriptions[0]?.filters).toEqual([
          {
            kinds: [24133],
            authors: [site.client.pubkey],
            "#p": [me.pubkey],
            since: START_MILLIS / 1000 - 60,
          },
        ]);
        expect(site.subscriptions.every(({ closed }) => closed)).toBe(true);
      }),
    ));

  it("refuses a kind outside the login policy and fails", () =>
    runTest(
      Effect.gen(function* () {
        const site = new FakeSite((site, reply) => {
          if (isAck(reply)) {
            site.send({
              id: "note",
              method: "sign_event",
              params: [noteTemplate],
            });
          }
        });
        const exit = yield* Fiber.await(
          yield* forkLogin(site, site.request({ perms: [] })),
        );
        expect(exit).toEqual(
          Exit.fail(
            expect.objectContaining({
              _tag: "NostrConnectRequestRefused",
              method: "sign_event",
              reason: "kind 1 is not allowed",
            }),
          ),
        );
        expect(site.replies[1]).toEqual({
          id: "note",
          error: "kind 1 is not allowed",
        });
        expect(site.subscriptions.every(({ closed }) => closed)).toBe(true);
      }),
    ));
});
