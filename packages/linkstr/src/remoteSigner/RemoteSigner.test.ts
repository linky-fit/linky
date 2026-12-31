import { Effect, Fiber, Layer } from "effect";
import { generateSecretKey, getPublicKey, verifyEvent } from "nostr-tools";
import * as nip44 from "nostr-tools/nip44";
import {
  BunkerSigner,
  createNostrConnectURI,
  parseBunkerInput,
} from "nostr-tools/nip46";
import { RelayUrl } from "../domain/primitives";
import { parseNostrConnectUri } from "../nostrConnect/codec";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import { NostrTransport } from "../services/NostrTransport";
import { makeIdentity } from "../testing";
import { RelayBusPool, relayBus } from "../testing/relayBus";
import { newSignerConnectionId } from "./codec";
import type { PairedSignerClient, SignerRequest } from "./domain";
import { RemoteSigner } from "./RemoteSigner";

const user = makeIdentity();
const friend = makeIdentity();
const relay = RelayUrl.make("wss://relay.test");

const run = <A, E>(
  program: (
    signer: RemoteSigner["Service"],
    pool: RelayBusPool,
  ) => Effect.Effect<A, E>,
): Promise<A> => {
  const bus = relayBus();
  return Effect.runPromise(
    Effect.flatMap(RemoteSigner, (signer) =>
      program(signer, new RelayBusPool(bus)),
    ).pipe(
      Effect.provide(
        RemoteSigner.layer.pipe(
          Layer.provide([
            LinkstrIdentity.fromSecretKey(user.secretKey),
            Layer.succeed(NostrTransport, bus),
          ]),
        ),
      ),
    ),
  );
};

/** Connects nostr-tools' client over a nostrconnect:// link, as an app would. */
const connected = (
  signer: RemoteSigner["Service"],
  pool: RelayBusPool,
  authorize: (request: SignerRequest) => Promise<boolean>,
) =>
  Effect.gen(function* () {
    const clientKey = generateSecretKey();
    const uri = createNostrConnectURI({
      clientPubkey: getPublicKey(clientKey),
      relays: [relay],
      secret: "s3cret",
      name: "Client",
    });
    const request = parseNostrConnectUri(uri);
    assert(request !== null);
    const opening = BunkerSigner.fromURI(clientKey, uri, { pool });
    const serving = yield* Effect.forkChild(
      signer.serve({
        connection: {
          id: newSignerConnectionId(),
          clientPubkey: request.clientPubkey,
          relays: request.relays,
        },
        authorize,
        greeting: { secret: request.secret, onSent: () => {} },
      }),
    );
    return { client: yield* Effect.promise(() => opening), serving };
  });

const note = { kind: 1, content: "hi", tags: [], created_at: 1_760_000_000 };
describe("RemoteSigner with nostr-tools' NIP-46 client", () => {
  it("serves a nostrconnect:// client until it logs out", () =>
    run((signer, pool) =>
      Effect.gen(function* () {
        const { client, serving } = yield* connected(
          signer,
          pool,
          async () => true,
        );
        expect(client.bp.pubkey).not.toBe(user.pubkey);
        yield* Effect.promise(async () => {
          await client.connect();
          await client.ping();
          expect(await client.getPublicKey()).toBe(user.pubkey);
          const signed = await client.signEvent(note);
          expect(verifyEvent(signed)).toBe(true);
          expect(signed).toMatchObject({ ...note, pubkey: user.pubkey });
          const key = nip44.getConversationKey(friend.secretKey, user.pubkey);
          const link = "https://github.com/cashubtc/nuts/blob/main/11.md";
          expect(
            await client.nip44Decrypt(friend.pubkey, nip44.encrypt(link, key)),
          ).toBe(link);
          expect(
            nip44.decrypt(await client.nip44Encrypt(friend.pubkey, "y"), key),
          ).toBe("y");
          expect(
            await client.nip04Decrypt(
              friend.pubkey,
              await client.nip04Encrypt(friend.pubkey, "z"),
            ),
          ).toBe("z");
          await expect(client.sendRequest("nip99_x", [])).rejects.toBe(
            "unsupported method nip99_x",
          );
          await client.logout();
        });
        yield* Fiber.join(serving);
      }),
    ));

  it("signs nothing the user did not allow, and still answers other requests meanwhile", () =>
    run((signer, pool) =>
      Effect.gen(function* () {
        let answerUser: (allowed: boolean) => void = () => {};
        const { client } = yield* connected(
          signer,
          pool,
          () => new Promise((resolve) => (answerUser = resolve)),
        );
        yield* Effect.promise(async () => {
          const signing = client.signEvent(note);
          await client.ping();
          answerUser(false);
          await expect(signing).rejects.toBe("rejected by the user");
        });
      }),
    ));

  // #546: an HTTP credential let a site claim the user's Lightning-address funds.
  it.each([
    ["an HTTP credential", 27235],
    ["a Linkauth login", 24139],
    ["a device authorization", 24138],
  ])("refuses %s even when everything is allowed", (_, kind) =>
    run((signer, pool) =>
      Effect.gen(function* () {
        const { client } = yield* connected(signer, pool, async () => true);
        yield* Effect.promise(() =>
          expect(client.signEvent({ ...note, kind })).rejects.toBe(
            `kind ${kind} is not allowed`,
          ),
        );
      }),
    ),
  );

  it.each([
    ["a token", "take this cashuAeyJtZW1vIjoi8J+UpSIsInRva2VuIjpbXX0="],
    [
      "proofs in a rumor",
      JSON.stringify({ kind: 14, content: JSON.stringify({ proofs: [{}] }) }),
    ],
    ["the key of a NIP-60 wallet", JSON.stringify([["privkey", "ab"]])],
  ])("never decrypts %s for a client that may read messages", (_, text) =>
    run((signer, pool) =>
      Effect.gen(function* () {
        const { client } = yield* connected(signer, pool, async () => true);
        const key = nip44.getConversationKey(friend.secretKey, user.pubkey);
        yield* Effect.promise(() =>
          expect(
            client.nip44Decrypt(friend.pubkey, nip44.encrypt(text, key)),
          ).rejects.toBe("the message carries ecash"),
        );
      }),
    ),
  );

  it("connects only the first bunker:// client that knows the secret", () =>
    run((signer, pool) =>
      Effect.gen(function* () {
        const { pairing, uri } = yield* signer.createPairing([relay]);
        const pointer = yield* Effect.promise(() => parseBunkerInput(uri));
        assert(pointer !== null);
        const paired: Array<PairedSignerClient> = [];
        yield* Effect.forkChild(
          signer.servePairing({
            pairing,
            authorize: async () => true,
            onPaired: (client) => paired.push(client) > 0,
          }),
        );
        // Until its subscription is open.
        yield* Effect.sleep("10 millis");
        const open = (secret: string | null) =>
          BunkerSigner.fromBunker(
            generateSecretKey(),
            { ...pointer, secret },
            { pool },
          );
        const answered = async (client: BunkerSigner) => {
          const silent = new Promise((resolve) =>
            setTimeout(() => resolve(false), 50),
          );
          return Promise.race([client.connect().then(() => true), silent]);
        };
        yield* Effect.promise(async () => {
          expect(await answered(open("guess"))).toBe(false);
          const client = open(pointer.secret);
          // Sent without waiting for the connect response, as Primal does.
          const connecting = client.connect({ name: "Desk" });
          expect(await client.getPublicKey()).toBe(user.pubkey);
          await connecting;
          expect(await answered(open(pointer.secret))).toBe(false);
        });
        expect(paired.map(({ metadata }) => metadata)).toEqual([
          { name: "Desk", url: null },
        ]);
      }),
    ));
});
