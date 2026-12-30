import { Effect, Exit, Layer } from "effect";
import { ClientId, RelayUrl, UnixSeconds } from "../domain/primitives";
import type { SignedWrapEvent } from "../internal/nostrEvent";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import type { NostrTransport } from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";
import { makeIdentity, recipientOf, stubWrapTransport } from "../testing";
import { BankOffers } from "./BankOffers";
import { BankOfferDraft, BankOfferId } from "./domain";
import type { BankOfferStatus } from "./domain";

const alice = makeIdentity();
const bob = makeIdentity();
const relayA = RelayUrl.make("wss://relay-a.test");
const relayB = RelayUrl.make("wss://relay-b.test");
const clientId = ClientId.make("client-42");
const offerId = BankOfferId.make("offer-1");

const runWith = <A, E>(
  transport: Layer.Layer<NostrTransport>,
  program: Effect.Effect<A, E, BankOffers>,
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
    program.pipe(
      Effect.provide(BankOffers.layer.pipe(Layer.provide(dependencies))),
    ),
  );
};

const makeDraft = (status: BankOfferStatus): BankOfferDraft =>
  new BankOfferDraft({
    to: bob.pubkey,
    offerId,
    status,
    amountSat: 10000,
    fiatAmount: "250.00",
    currency: "CZK",
    spdPayload: "SPD*test",
    expiresAtSec: UnixSeconds.make(2100000000),
    clientId,
  });

describe("BankOffers.send", () => {
  it.each(["offered", "accepted", "bank_details_sent"] as const)(
    "publishes %s only after the self copy is accepted",
    async (status) => {
      const published: Array<SignedWrapEvent> = [];
      const sent = await runWith(
        stubWrapTransport(published),
        Effect.gen(function* () {
          const bankOffers = yield* BankOffers;
          return yield* bankOffers.send(makeDraft(status));
        }),
      );
      assert(Exit.isSuccess(sent));
      expect(published.map(recipientOf)).toEqual([alice.pubkey, bob.pubkey]);

      published.length = 0;
      const refused = await runWith(
        stubWrapTransport(
          published,
          (wrap) => recipientOf(wrap) === bob.pubkey,
        ),
        Effect.gen(function* () {
          const bankOffers = yield* BankOffers;
          return yield* bankOffers.send(makeDraft(status));
        }),
      );
      expect(published.map(recipientOf)).toEqual([alice.pubkey]);
      expect(refused).toEqual(
        Exit.fail(expect.objectContaining({ _tag: "NoRelayReachable" })),
      );
    },
  );
});
