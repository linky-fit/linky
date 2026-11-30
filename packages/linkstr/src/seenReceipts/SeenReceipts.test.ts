import { Deferred, Effect, Exit, Layer, Result } from "effect";
import { ClientId, RelayUrl, UnixSeconds } from "../domain/primitives";
import { unwrapToRumor } from "../internal/giftWrap";
import { firstTagValue, tagValues } from "../internal/nostrEvent";
import type { SignedWrapEvent } from "../internal/nostrEvent";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import { NostrTransport } from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";
import {
  makeIdentity,
  recipientOf,
  stubWrapTransport,
  stubWrapTransportService,
} from "../testing";
import { SeenReceiptDraft } from "./domain";
import { SeenReceipts } from "./SeenReceipts";

const alice = makeIdentity();
const bob = makeIdentity();

const relayA = RelayUrl.make("wss://relay-a.test");
const relayB = RelayUrl.make("wss://relay-b.test");

const draft = new SeenReceiptDraft({
  to: bob.pubkey,
  sinceSec: UnixSeconds.make(1_753_000_000),
  seenUpToSec: UnixSeconds.make(1_753_999_000),
  clientId: ClientId.make("client-42"),
});

const runWith = <A, E>(
  transport: Layer.Layer<NostrTransport>,
  program: Effect.Effect<A, E, SeenReceipts>,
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
      Effect.provide(SeenReceipts.layer.pipe(Layer.provide(dependencies))),
    ),
  );
};

describe("SeenReceipts.send", () => {
  it("publishes one wrap per copy and returns a full receipt", async () => {
    const published: Array<SignedWrapEvent> = [];
    const exit = await runWith(
      stubWrapTransport(published),
      Effect.gen(function* () {
        const receipts = yield* SeenReceipts;
        return yield* receipts.send(draft);
      }),
    );

    assert(Exit.isSuccess(exit));
    const receipt = exit.value;

    expect(receipt.clientId).toBe("client-42");
    expect(receipt.selfCopy.acceptedBy).toEqual([relayA, relayB]);
    expect(receipt.recipientCopy.acceptedBy).toEqual([relayA, relayB]);

    expect(published).toHaveLength(2);
    const recipients = published.map(recipientOf);
    expect(recipients).toContain(alice.pubkey);
    expect(recipients).toContain(bob.pubkey);

    // Both copies must decrypt to the same rumor: the receipt's rumorId.
    for (const wrap of published) {
      const key =
        recipientOf(wrap) === alice.pubkey ? alice.secretKey : bob.secretKey;
      const rumor = Result.getOrThrow(unwrapToRumor(wrap, key));
      expect(rumor.id).toBe(receipt.rumorId);
      expect(rumor.kind).toBe(24136);
      expect(rumor.content).toBe(String(draft.seenUpToSec));
      expect(firstTagValue(rumor.tags, "since")).toBe(String(draft.sinceSec));
      expect(firstTagValue(rumor.tags, "linky")).toBe("seen_receipt");
      expect(firstTagValue(rumor.tags, "client")).toBe("client-42");
      expect(tagValues(rumor.tags, "p")).toEqual([bob.pubkey, alice.pubkey]);
    }
  });

  it("with recipientFirst, publishes the self copy only after a relay accepted the peer's", async () => {
    const published: Array<SignedWrapEvent> = [];
    const exit = await runWith(
      stubWrapTransport(published),
      Effect.flatMap(SeenReceipts, (receipts) =>
        receipts.send(new SeenReceiptDraft({ ...draft, recipientFirst: true })),
      ),
    );

    assert(Exit.isSuccess(exit));
    expect(published.map(recipientOf)).toEqual([bob.pubkey, alice.pubkey]);
  });

  it("with recipientFirst, publishes no self copy when every relay rejects the peer's", async () => {
    const published: Array<SignedWrapEvent> = [];
    const exit = await runWith(
      stubWrapTransport(published, (wrap) => recipientOf(wrap) !== bob.pubkey),
      Effect.flatMap(SeenReceipts, (receipts) =>
        receipts.send(new SeenReceiptDraft({ ...draft, recipientFirst: true })),
      ),
    );

    assert(Exit.isFailure(exit));
    expect(published.map(recipientOf)).toEqual([bob.pubkey]);
  });
});

describe("SeenReceipts.sendLatest", () => {
  const connectingTransport = (
    published: Array<SignedWrapEvent>,
    connected: Deferred.Deferred<boolean>,
  ): Layer.Layer<NostrTransport> =>
    Layer.succeed(NostrTransport, {
      ...stubWrapTransportService(published),
      connect: () => Deferred.await(connected),
    });

  it("asks for the draft only once a write relay is connected, and publishes that one", async () => {
    const published: Array<SignedWrapEvent> = [];
    const connected = Deferred.makeUnsafe<boolean>();
    let seenUpToSec = 1_753_999_000;
    const sending = runWith(
      connectingTransport(published, connected),
      Effect.flatMap(SeenReceipts, (receipts) =>
        receipts.sendLatest(
          () =>
            new SeenReceiptDraft({
              ...draft,
              seenUpToSec: UnixSeconds.make(seenUpToSec),
            }),
        ),
      ),
    );
    seenUpToSec = 1_753_999_500;
    Deferred.doneUnsafe(connected, Exit.succeed(true));

    assert(Exit.isSuccess(await sending));
    const rumor = Result.getOrThrow(
      unwrapToRumor(
        published.find((wrap) => recipientOf(wrap) === bob.pubkey)!,
        bob.secretKey,
      ),
    );
    expect(rumor.content).toBe("1753999500");
  });

  it("publishes nothing when no write relay connects or the draft is gone", async () => {
    for (const [isConnected, next] of [
      [false, draft],
      [true, null],
    ] as const) {
      const published: Array<SignedWrapEvent> = [];
      const connected = Deferred.makeUnsafe<boolean>();
      Deferred.doneUnsafe(connected, Exit.succeed(isConnected));
      const exit = await runWith(
        connectingTransport(published, connected),
        Effect.flatMap(SeenReceipts, (receipts) =>
          receipts.sendLatest(() => next),
        ),
      );

      expect(exit).toEqual(Exit.succeed(null));
      expect(published).toEqual([]);
    }
  });
});
