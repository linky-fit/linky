import { finalizeEvent } from "nostr-tools";
import { RelayLists } from "../relayLists/RelayLists";
import { runLinkstr } from "../headless";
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
  it("discovers signed inbox and sat mint preferences once and refuses sender-only success", async () => {
    const inbox = RelayUrl.make("wss://inbox.test");
    const write = RelayUrl.make("wss://write.test");
    const sign = (kind: number, tags: string[][]) =>
      finalizeEvent(
        { kind, tags, content: "", created_at: 123 },
        bob.secretKey,
      );
    const reads: RelayUrl[] = [];
    const published: SignedWrapEvent[] = [];
    const targets: RelayUrl[] = [];
    const transport = stubWrapTransport(
      published,
      (_, relay) => {
        targets.push(relay);
        return relay === relayA;
      },
      {
        fetch: (relay) => {
          reads.push(relay);
          return Effect.succeed(
            relay === write
              ? [
                  sign(10050, [["relay", inbox]]),
                  sign(10019, [
                    ["mint", "https://sat.test", "sat"],
                    ["mint", "https://usd.test", "usd"],
                    ["relay", relayB],
                  ]),
                ]
              : [
                  sign(10002, [
                    ["r", write, "write"],
                    ["r", relayB, "read"],
                  ]),
                ],
          );
        },
      },
    );
    const result = await runLinkstr(
      {
        secretKey: alice.secretKey,
        readRelays: [relayA],
        writeRelays: [relayA],
        dmRelays: [relayA],
        transport,
      },
      Effect.gen(function* () {
        const lists = yield* RelayLists;
        const [a, b] = yield* Effect.all(
          [
            lists.fetchPeerPreferences(bob.pubkey, [relayB]),
            lists.fetchPeerPreferences(bob.pubkey, [relayB]),
          ],
          { concurrency: "unbounded" },
        );
        expect(a).toEqual(b);
        expect(a).toMatchObject({
          dmRelays: [inbox],
          satMints: ["https://sat.test"],
        });
        return yield* Effect.result(
          (yield* Chat).sendToken(
            new TokenMessageDraft({
              to: bob.pubkey,
              token: cashuToken,
              recipientRelays: [relayB],
            }),
          ),
        );
      }),
    );
    expect(Result.isFailure(result)).toBe(true);
    expect(targets).toEqual([inbox]);
    expect(reads).toEqual([relayA, relayB, write]);
  });

  it("does not deliver to a hint or a forged inbox when the peer has no signed list", async () => {
    const forged = finalizeEvent(
      { kind: 10050, created_at: 123, tags: [["relay", relayB]], content: "" },
      bob.secretKey,
    );
    const published: SignedWrapEvent[] = [];
    const transport = stubWrapTransport(published, () => true, {
      fetch: () => Effect.succeed([{ ...forged, sig: "00".repeat(64) }]),
    });
    const result = await runLinkstr(
      {
        secretKey: alice.secretKey,
        readRelays: [relayA],
        writeRelays: [relayA],
        dmRelays: [relayA],
        transport,
      },
      Effect.gen(function* () {
        return yield* Effect.result(
          (yield* Chat).sendToken(
            new TokenMessageDraft({
              to: bob.pubkey,
              token: cashuToken,
              recipientRelays: [relayB],
            }),
          ),
        );
      }),
    );
    expect(Result.isFailure(result)).toBe(true);
    expect(published).toHaveLength(0);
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
