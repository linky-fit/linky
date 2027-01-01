import { Effect, Fiber, Layer } from "effect";
import { generateSecretKey, getPublicKey, verifyEvent } from "nostr-tools";
import type { Event as NostrToolsEvent } from "nostr-tools";
import * as nip44 from "nostr-tools/nip44";
import {
  BunkerSigner,
  createNostrConnectURI,
  parseBunkerInput,
} from "nostr-tools/nip46";
import { RelayUrl } from "../domain/primitives";
import { SignedPlainEvent } from "../internal/nostrEvent";
import { parseNostrConnectUri } from "../nostrConnect/codec";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import { NostrTransport } from "../services/NostrTransport";
import type { NostrTransportService } from "../services/NostrTransport";
import { makeIdentity } from "../testing";
import { RelayBusPool, relayBus } from "../testing/relayBus";
import { newSignerConnectionId } from "./codec";
import type {
  AuthorizeSignerRequest,
  PairedSignerClient,
  SignerDecision,
} from "./domain";
import { RemoteSigner } from "./RemoteSigner";

const user = makeIdentity();
const friend = makeIdentity();
const relay = RelayUrl.make("wss://relay.test");

const run = <A, E>(
  program: (
    signer: RemoteSigner["Service"],
    pool: RelayBusPool,
    bus: NostrTransportService,
  ) => Effect.Effect<A, E>,
): Promise<A> => {
  const bus = relayBus();
  return Effect.runPromise(
    Effect.flatMap(RemoteSigner, (signer) =>
      program(signer, new RelayBusPool(bus), bus),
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
  authorize: AuthorizeSignerRequest,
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
    const connection = {
      id: newSignerConnectionId(),
      clientPubkey: request.clientPubkey,
      relays: request.relays,
    };
    const serving = yield* Effect.forkChild(
      signer.serve({
        connection,
        authorize,
        greeting: { secret: request.secret, onSent: () => {} },
      }),
    );
    const client = yield* Effect.promise(() => opening);
    return { client, connection, serving };
  });

const note = { kind: 1, content: "hi", tags: [], created_at: 1_760_000_000 };
describe("RemoteSigner with nostr-tools' NIP-46 client", () => {
  it("serves a nostrconnect:// client until it logs out", () =>
    run((signer, pool) =>
      Effect.gen(function* () {
        const { client, serving } = yield* connected(
          signer,
          pool,
          async () => "allow",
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
        let answerUser: (decision: SignerDecision) => void = () => {};
        const { client } = yield* connected(
          signer,
          pool,
          () => new Promise((resolve) => (answerUser = resolve)),
        );
        yield* Effect.promise(async () => {
          const signing = client.signEvent(note);
          await client.ping();
          answerUser("refuse");
          await expect(signing).rejects.toBe("rejected by the user");
        });
      }),
    ));

  it("asks on every device and takes the first answer", () =>
    run((signer, pool, bus) =>
      Effect.gen(function* () {
        const device = () => {
          const waiting: Array<{
            readonly signal: AbortSignal;
            readonly decide: (decision: SignerDecision) => void;
          }> = [];
          const authorize: AuthorizeSignerRequest = (_, signal) =>
            new Promise((decide) => waiting.push({ signal, decide }));
          const asked = (count: number) =>
            Effect.promise(() =>
              vi.waitFor(() => {
                const question = waiting[count - 1];
                assert(question !== undefined);
                return question;
              }),
            );
          return { asked, authorize, waiting };
        };
        const [phone, desktop, late] = [device(), device(), device()];
        const { client, connection } = yield* connected(
          signer,
          pool,
          phone.authorize,
        );
        yield* Effect.forkChild(
          signer.serve({ connection, authorize: desktop.authorize }),
        );
        const sent: Array<NostrToolsEvent> = [];
        yield* Effect.forkChild(
          bus.subscribe(relay, [{ kinds: [24133] }], (event) =>
            sent.push(event),
          ),
        );
        yield* Effect.sleep("10 millis");

        const signing = client.signEvent(note);
        const ignored = yield* phone.asked(1);
        const approved = yield* desktop.asked(1);
        // A prompt that expires on an idle device must not answer for the user.
        ignored.decide("ignore");
        yield* Effect.sleep("10 millis");
        expect(sent).toHaveLength(1);
        approved.decide("allow");
        expect((yield* Effect.promise(() => signing)).pubkey).toBe(user.pubkey);

        const refused = client.signEvent(note).catch((error: unknown) => error);
        const closed = yield* phone.asked(2);
        (yield* desktop.asked(2)).decide("refuse");
        expect(yield* Effect.promise(() => refused)).toBe(
          "rejected by the user",
        );
        yield* Effect.promise(() =>
          vi.waitFor(() => expect(closed.signal.aborted).toBe(true)),
        );
        expect(sent).toHaveLength(4);

        // Another relay can bring the answer before the request.
        const [, , request, response] = sent;
        assert(request !== undefined && response !== undefined);
        yield* Effect.forkChild(
          signer.serve({ connection, authorize: late.authorize }),
        );
        yield* Effect.sleep("10 millis");
        for (const event of [response, request])
          yield* bus.publish([relay], new SignedPlainEvent(Object(event)));
        yield* Effect.sleep("10 millis");
        expect(late.waiting).toEqual([]);
        expect(sent).toHaveLength(6);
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
        const { client } = yield* connected(signer, pool, async () => "allow");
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
        const { client } = yield* connected(signer, pool, async () => "allow");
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
            authorize: async () => "allow",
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
