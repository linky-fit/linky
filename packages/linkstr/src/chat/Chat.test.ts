import { Effect, Exit, Layer, Result } from "effect";
import { ClientId, RelayUrl } from "../domain/primitives";
import { unwrapToRumor } from "../internal/giftWrap";
import type { SignedWrapEvent } from "../internal/nostrEvent";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import type { NostrTransport } from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";
import { makeIdentity, recipientOf, stubWrapTransport } from "../testing";
import { Chat } from "./Chat";
import {
  CashuTokenText,
  PaymentRequestPayloadText,
  TokenMessageDraft,
} from "./domain";

const alice = makeIdentity();
const bob = makeIdentity();
const relayA = RelayUrl.make("wss://relay-a.test");
const relayB = RelayUrl.make("wss://relay-b.test");
const clientId = ClientId.make("client-42");
const cashuToken = CashuTokenText.make(
  `cashuA${Buffer.from(
    JSON.stringify({
      token: [{ mint: "https://mint.test", proofs: [{ amount: 8 }] }],
      unit: "sat",
    }),
  ).toString("base64url")}`,
);

const runWith = <A, E>(
  transport: Layer.Layer<NostrTransport>,
  program: Effect.Effect<A, E, Chat>,
): Promise<Exit.Exit<A, E>> => {
  const dependencies = Layer.mergeAll(
    LinkstrIdentity.fromSecretKey(alice.secretKey),
    RelayPolicy.fixed({
      readRelays: [relayA, relayB],
      writeRelays: [relayA, relayB],
    }),
    transport,
  );
  return Effect.runPromiseExit(
    program.pipe(Effect.provide(Chat.layer.pipe(Layer.provide(dependencies)))),
  );
};

describe("Chat token sends", () => {
  it("publishes two token wraps with the token rumor to each side", async () => {
    const published: Array<SignedWrapEvent> = [];
    const exit = await runWith(
      stubWrapTransport(published),
      Effect.gen(function* () {
        const chat = yield* Chat;
        return yield* chat.sendToken(
          new TokenMessageDraft({
            to: bob.pubkey,
            token: cashuToken,
            clientId,
          }),
        );
      }),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value.clientId).toBe(clientId);
    expect(exit.value.selfCopy.acceptedBy).toEqual([relayA, relayB]);
    expect(exit.value.recipientCopy.acceptedBy).toEqual([relayA, relayB]);
    expect(published).toHaveLength(2);

    for (const wrap of published) {
      const key =
        recipientOf(wrap) === alice.pubkey ? alice.secretKey : bob.secretKey;
      const rumor = Result.getOrThrow(unwrapToRumor(wrap, key));
      expect(rumor.id).toBe(exit.value.rumorId);
      expect(rumor.kind).toBe(14);
      expect(rumor.content).toBe(cashuToken);
    }
  });

  it("sends a NUT-18 payload as one recipient wrap on the write relays and the request's relays", async () => {
    const published: Array<SignedWrapEvent> = [];
    const nprofileRelay = RelayUrl.make("wss://payee-inbox.test");
    const payload = PaymentRequestPayloadText.make(
      JSON.stringify({
        id: "pay-1",
        mint: "https://mint.test",
        unit: "sat",
        proofs: [{ id: "00ad268c4d1f5826", amount: 8, secret: "s", C: "02ab" }],
      }),
    );
    const exit = await runWith(
      stubWrapTransport(published),
      Effect.gen(function* () {
        const chat = yield* Chat;
        return yield* chat.sendToken(
          new TokenMessageDraft({
            to: bob.pubkey,
            token: payload,
            recipientRelays: [nprofileRelay, relayA],
            clientId,
          }),
        );
      }),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value.recipientCopy.acceptedBy).toEqual([
      relayA,
      relayB,
      nprofileRelay,
    ]);
    expect(exit.value.selfCopy.acceptedBy).toEqual([relayA, relayB]);
    const recipientWraps = published.filter(
      (wrap) => recipientOf(wrap) === bob.pubkey,
    );
    expect(new Set(recipientWraps.map((wrap) => wrap.id)).size).toBe(1);
    const rumor = Result.getOrThrow(
      unwrapToRumor(recipientWraps[0]!, bob.secretKey),
    );
    expect(rumor.kind).toBe(14);
    expect(rumor.content).toBe(payload);
  });

  it("rejects payload text without proofs", () => {
    expect(() =>
      PaymentRequestPayloadText.make(
        JSON.stringify({ mint: "https://mint.test", unit: "sat", proofs: [] }),
      ),
    ).toThrow();
  });

  it("never publishes a token's self copy the recipient did not get", async () => {
    const published: Array<SignedWrapEvent> = [];
    const exit = await runWith(
      stubWrapTransport(
        published,
        (wrap) => recipientOf(wrap) === alice.pubkey,
      ),
      Effect.gen(function* () {
        const chat = yield* Chat;
        return yield* chat.sendToken(
          new TokenMessageDraft({
            to: bob.pubkey,
            token: cashuToken,
            clientId,
          }),
        );
      }),
    );

    expect(exit).toEqual(
      Exit.fail(
        expect.objectContaining({ _tag: "NoRelayReachable", clientId }),
      ),
    );
    expect(published.map(recipientOf)).toEqual([bob.pubkey]);
  });
});
