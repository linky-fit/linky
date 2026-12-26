import { Effect, Exit, Layer, Result, Stream } from "effect";
import type { Event as NostrToolsEvent, Filter } from "nostr-tools";
import { encrypt } from "nostr-tools/nip44";
import { PrivateImage } from "../chat/domain";
import { Pubkey, RelayUrl, UnixSeconds } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import type { InspectorEvent } from "../inspector/events";
import { signPlainEvent } from "../internal/plainEvent";
import { nip44ConversationKey } from "../internal/secp256k1";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import { NostrTransport } from "../services/NostrTransport";
import type { NostrTransportService } from "../services/NostrTransport";
import type { LinkstrIdentityService } from "../services/LinkstrIdentity";
import { RelayPolicy } from "../services/RelayPolicy";
import { eventually, makeIdentity } from "../testing";
import type { SignedPlainEvent } from "../testing";
import {
  decodeListingsEvent,
  encodeListingsEvents,
  encryptedLength,
  LISTINGS_KIND,
  LISTINGS_MAX_EVENT_BYTES,
} from "./codec";
import {
  emptyListingsDocument,
  LISTING_DESCRIPTION_MAX_LENGTH,
  Listing,
  ListingAmount,
  ListingCurrency,
  ListingsAudience,
  ListingsDocument,
  ListingsDraft,
  SharedListing,
} from "./domain";
import type { ListingsUpdated } from "./events";
import { Listings, ListingsDraftOutdated } from "./Listings";

const alice = makeIdentity();
const bob = makeIdentity();
const carol = makeIdentity();
const relayA = RelayUrl.make("wss://relay-a.test");
const relayB = RelayUrl.make("wss://relay-b.test");
const base = 1_754_000_000;

const eggs = new Listing({
  id: "eggs",
  side: "offer",
  title: "Domácí vajíčka",
  amount: ListingAmount.make("90"),
  currency: ListingCurrency.make("CZK"),
  unit: "za 10 ks",
});

const document = new ListingsDocument({
  cash: "offer",
  trustedMints: ["https://mint.example/issuer"],
  listings: [eggs],
});

const dropReason = <A, E>(result: Result.Result<A, E>): E | null =>
  Result.isFailure(result) ? result.failure : null;
const documentOf = <A, E>(
  result: Result.Result<{ readonly document: A }, E>,
): A | null => (Result.isSuccess(result) ? result.success.document : null);

const listingsEvent = (
  author: LinkstrIdentityService,
  recipients: ReadonlyArray<Pubkey>,
  createdAt: number,
  content: ListingsDocument = document,
): SignedPlainEvent => {
  const [event] = chunkEvents(author, recipients, createdAt, content);
  if (event === undefined) throw new Error("a publish has a chunk");
  return event;
};

const encodeEvents = (author: LinkstrIdentityService, draft: ListingsDraft) =>
  Effect.runSync(
    encodeListingsEvents(draft, (recipient) =>
      nip44ConversationKey(author.secretKey, recipient),
    ),
  );

/** Every chunk of one publish, signed with the publish's one `created_at`. */
const chunkEvents = (
  author: LinkstrIdentityService,
  recipients: ReadonlyArray<Pubkey>,
  createdAt: number,
  content: ListingsDocument = document,
): Array<SignedPlainEvent> =>
  encodeEvents(
    author,
    new ListingsDraft({ document: content, recipients }),
  ).map((template) =>
    signPlainEvent(template, UnixSeconds.make(createdAt), author.secretKey),
  );

describe("listings codec", () => {
  it("only lets the other contacts read reports, even with access to the shared document", () => {
    const reports = [
      { author: bob.pubkey, at: 1 },
      { author: bob.pubkey, listingId: "eggs", at: 2 },
    ];
    const event = listingsEvent(
      alice,
      [bob.pubkey, carol.pubkey],
      base,
      new ListingsDocument({ reports }),
    );
    expect(JSON.stringify(event)).not.toContain(bob.pubkey);
    expect(documentOf(decodeListingsEvent(event, bob.secretKey))).toEqual(
      emptyListingsDocument,
    );
    expect(
      documentOf(decodeListingsEvent(event, carol.secretKey))?.reports,
    ).toEqual(reports);
    expect(
      documentOf(decodeListingsEvent(event, makeIdentity().secretKey)),
    ).toEqual(emptyListingsDocument);
  });

  it("lets every recipient, and nobody else, read the document", () => {
    const event = listingsEvent(alice, [bob.pubkey, carol.pubkey], base);
    expect(event.kind).toBe(LISTINGS_KIND);
    expect(event.tags.slice(0, 2)).toEqual([
      ["d", "listings"],
      ["linky", "listings"],
    ]);
    expect(event.tags.filter((tag) => tag[0] === "slot")).toHaveLength(2);
    expect(event.content).not.toContain("vajíčka");
    expect(event.content).not.toContain("mint.example");

    for (const reader of [bob, carol]) {
      expect(documentOf(decodeListingsEvent(event, reader.secretKey))).toEqual(
        document,
      );
    }
    const stranger = makeIdentity();
    expect(documentOf(decodeListingsEvent(event, stranger.secretKey))).toEqual(
      emptyListingsDocument,
    );
    // The author keeps no slot for themselves.
    expect(documentOf(decodeListingsEvent(event, alice.secretKey))).toEqual(
      emptyListingsDocument,
    );
  });
});

const listingImage = new PrivateImage({
  url: "https://blossom.test/abc",
  fileType: "image/jpeg",
  encryptionAlgorithm: "aes-gcm",
  key: "a".repeat(64),
  nonce: "b".repeat(24),
  encryptedSha256: "c".repeat(64),
  originalSha256: "d".repeat(64),
  encryptedSize: 1024,
  width: 800,
  height: 600,
  storageEncoding: "base64",
});

describe("listing audiences", () => {
  const honey = new Listing({ ...eggs, id: "honey", title: "Med z lesa" });
  const audienceEvents = (recipients: ReadonlyArray<Pubkey>) =>
    encodeEvents(
      alice,
      new ListingsDraft({
        document,
        recipients,
        audiences: [
          new ListingsAudience({ listings: [honey], recipients: [bob.pubkey] }),
        ],
      }),
    ).map((template) =>
      signPlainEvent(template, UnixSeconds.make(base), alice.secretKey),
    );

  it("lets only the audience read its listings, after the document's", () => {
    const [event] = audienceEvents([bob.pubkey, carol.pubkey]);
    if (event === undefined) throw new Error("a publish has a chunk");
    expect(event.content).not.toContain(honey.title);
    expect(
      documentOf(decodeListingsEvent(event, bob.secretKey))?.listings,
    ).toEqual([eggs, honey]);
    expect(documentOf(decodeListingsEvent(event, carol.secretKey))).toEqual(
      document,
    );
  });

  it("gives every slot part keys of one length, so a relay cannot tell the members", () => {
    const [event] = audienceEvents([bob.pubkey, carol.pubkey]);
    if (event === undefined) throw new Error("a publish has a chunk");
    const lengths = event.tags
      .filter((tag) => tag[0] === "slot")
      .map((tag) => tag[3]?.length);
    expect(lengths).toHaveLength(2);
    expect(new Set(lengths).size).toBe(1);
    expect(lengths[0]).toBeGreaterThan(0);
  });

  it("keeps the content key where a reader without parts looks for it", () => {
    const [event] = audienceEvents([bob.pubkey]);
    if (event === undefined) throw new Error("a publish has a chunk");
    const withoutParts = signPlainEvent(
      {
        kind: event.kind,
        content: event.content,
        tags: event.tags
          .filter((tag) => tag[0] !== "part")
          .map((tag) => (tag[0] === "slot" ? tag.slice(0, 3) : tag)),
      },
      UnixSeconds.make(base),
      alice.secretKey,
    );
    expect(
      documentOf(decodeListingsEvent(withoutParts, bob.secretKey)),
    ).toEqual(document);
  });
});

it("knows the length of a payload without encrypting it, at every padding step", () => {
  const key = new Uint8Array(32).fill(1);
  const steps = [32, 64, 224, 256, 320, 512, 1_024, 4_096, 40_960, 45_056];
  for (const bytes of [1, ...steps, 65_535].flatMap((step) => [
    step,
    step + 1,
  ])) {
    const text = "x".repeat(bytes);
    expect(encryptedLength(text)).toBe(encrypt(text, key).length);
  }
  const czech = "Domácí vajíčka 🥚";
  expect(encryptedLength(czech)).toBe(encrypt(czech, key).length);
});

describe("network listings", () => {
  it("passes on only as many listings as leave room for the slots, first ones first", () => {
    const long = (index: number) =>
      new SharedListing({
        author: carol.pubkey,
        listing: new Listing({
          ...eggs,
          id: `long-${index}`,
          description: "x".repeat(LISTING_DESCRIPTION_MAX_LENGTH),
        }),
      });
    const passedOn = Array.from({ length: 200 }, (_, index) => long(index));
    const events = chunkEvents(
      alice,
      [bob.pubkey],
      base,
      new ListingsDocument({ listings: [eggs], passedOn }),
    );
    for (const event of events) {
      expect(JSON.stringify(event).length).toBeLessThanOrEqual(
        LISTINGS_MAX_EVENT_BYTES,
      );
    }
    const [event] = events;
    if (event === undefined) throw new Error("a publish has a chunk");
    const read = documentOf(decodeListingsEvent(event, bob.secretKey));
    expect(read?.listings).toEqual([eggs]);
    const kept = read?.passedOn ?? [];
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(passedOn.length);
    expect(kept).toEqual(passedOn.slice(0, kept.length));
  });
});

describe("listings chunks", () => {
  it("drops a chunk past the publish's chunk count", () => {
    const event = signPlainEvent(
      {
        kind: LISTINGS_KIND,
        tags: [
          ["d", "listings:2"],
          ["chunks", "2"],
        ],
        content: "",
      },
      UnixSeconds.make(base),
      alice.secretKey,
    );
    expect(dropReason(decodeListingsEvent(event, bob.secretKey))).toBe(
      "malformed-chunk",
    );
  });
});

interface FakeSubscription {
  readonly relay: RelayUrl;
  readonly filters: ReadonlyArray<Filter>;
  readonly onEvent: (event: NostrToolsEvent) => void;
}

const watchTransport = (
  subscriptions: Array<FakeSubscription>,
): NostrTransportService => ({
  publish: () => Effect.die("publish not under test"),
  subscribe: (relay, filters, onEvent) =>
    Effect.suspend(() => {
      subscriptions.push({ relay, filters, onEvent });
      return Effect.never;
    }),
  fetch: () => Effect.die("fetch not under test"),
});

interface WatchContext {
  readonly subscriptions: Array<FakeSubscription>;
  readonly facts: Array<ListingsUpdated>;
  readonly inspected: Array<InspectorEvent>;
}

const withWatch = <A>(
  reader: LinkstrIdentityService,
  pubkeys: ReadonlyArray<Pubkey>,
  body: (context: WatchContext) => Effect.Effect<A, Error>,
): Promise<A> => {
  const subscriptions: Array<FakeSubscription> = [];
  const facts: Array<ListingsUpdated> = [];
  const inspected: Array<InspectorEvent> = [];
  return Effect.gen(function* () {
    const inspector = yield* Inspector;
    yield* Effect.forkScoped(
      Stream.runForEach(inspector.events, (event) =>
        Effect.sync(() => inspected.push(event)),
      ),
    );
    const listings = yield* Listings;
    const stream = yield* listings.watch(pubkeys);
    yield* Effect.forkScoped(
      Stream.runForEach(stream, (fact) => Effect.sync(() => facts.push(fact))),
    );
    yield* eventually(() => subscriptions.length === 2);
    return yield* body({ subscriptions, facts, inspected });
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Listings.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            LinkstrIdentity.fromSecretKey(reader.secretKey),
            Layer.succeed(NostrTransport, watchTransport(subscriptions)),
            RelayPolicy.fixed({
              readRelays: [relayA, relayB],
              writeRelays: [],
            }),
          ),
        ),
        Layer.provideMerge(Inspector.live),
      ),
    ),
    Effect.runPromise,
  );
};

describe("Listings.watch", () => {
  it("keeps a listing photo's key and nonce out of the routed inspector event", () =>
    withWatch(bob, [alice.pubkey], ({ inspected, subscriptions }) =>
      Effect.gen(function* () {
        const withImage = new ListingsDocument({
          listings: [new Listing({ ...eggs, image: listingImage })],
        });
        subscriptions[0]?.onEvent(
          listingsEvent(alice, [bob.pubkey], base, withImage),
        );
        const routed = () =>
          inspected.filter((event) => event._tag === "ProfileWatchRouted");
        yield* eventually(() =>
          JSON.stringify(routed()).includes(listingImage.url),
        );
        expect(JSON.stringify(routed())).not.toContain(listingImage.key);
        expect(JSON.stringify(routed())).not.toContain(listingImage.nonce);
      }),
    ));
});

/** Runs `body` with a publishing service whose relay takes everything, telling `onSent` of each event. */
const withPublish = <A, E>(
  onSent: (event: SignedPlainEvent) => void,
  body: (listings: Listings["Service"]) => Effect.Effect<A, E>,
): Promise<A> =>
  Effect.runPromise(
    Effect.flatMap(Listings, body).pipe(
      Effect.provide(
        Listings.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              LinkstrIdentity.fromSecretKey(alice.secretKey),
              Layer.succeed(NostrTransport, {
                ...watchTransport([]),
                publish: (relays, event) =>
                  Effect.sync(() => {
                    if (event.kind === LISTINGS_KIND) onSent(event);
                    return relays.map((relay) => ({
                      relay,
                      accepted: true as const,
                      detail: "ok",
                    }));
                  }),
              }),
              RelayPolicy.fixed({
                readRelays: [relayA],
                writeRelays: [relayA],
              }),
            ),
          ),
        ),
      ),
    ),
  );

/** What `reader` sees in the end: the document of the newest event with a slot of theirs. */
const newestFor = (
  events: ReadonlyArray<SignedPlainEvent>,
  reader: LinkstrIdentityService,
) =>
  events
    .toSorted((x, y) => x.created_at - y.created_at)
    .flatMap((event) => {
      const read = decodeListingsEvent(event, reader.secretKey);
      return Result.isSuccess(read) && read.success.reachesReader
        ? [read.success.document]
        : [];
    })
    .at(-1);

describe("Listings.publish", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends the rest at once when told to hurry, though the timers it pauses with stand still", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const readers = Array.from({ length: 60 }, () => makeIdentity());
    const sent: Array<SignedPlainEvent> = [];
    let hurryUp = () => {};
    const hurry = new Promise<void>((resolve) => (hurryUp = resolve));
    const publishing = withPublish(
      (event) => sent.push(event),
      (listings) =>
        listings.publish(
          new ListingsDraft({
            document,
            recipients: readers.map(({ pubkey }) => pubkey),
          }),
          { hurry },
        ),
    );
    await new Promise((done) => setImmediate(done));
    expect(sent).toEqual([]);

    hurryUp();
    await publishing;
    expect(sent).toHaveLength(1);
    expect(sent[0]?.tags.filter(([tag]) => tag === "slot")).toHaveLength(
      readers.length,
    );
  });

  it("stops at the event before which the draft changed, and the next publish replaces it for every reader", async () => {
    const readers = Array.from({ length: 60 }, () => makeIdentity());
    const draft = (title: string) =>
      new ListingsDraft({
        document: new ListingsDocument({
          listings: Array.from(
            { length: 58 },
            (_, index) =>
              new Listing({
                ...eggs,
                id: `long-${index}`,
                title,
                description: "x".repeat(LISTING_DESCRIPTION_MAX_LENGTH),
              }),
          ),
        }),
        recipients: readers.map(({ pubkey }) => pubkey),
      });
    const sent: Array<SignedPlainEvent> = [];
    let current = true;
    const [outdated, corrected] = await withPublish(
      (event) => {
        sent.push(event);
        current = false;
      },
      (listings) =>
        Effect.gen(function* () {
          const first = yield* Effect.exit(
            listings.publish(draft("Before"), { isCurrent: () => current }),
          );
          const partly = sent.length;
          yield* listings.publish(draft("After"));
          return [{ first, partly }, sent.length - partly] as const;
        }),
    );
    expect(corrected).toBeGreaterThan(1);
    expect(outdated.partly).toBe(1);
    expect(outdated.first).toMatchObject(
      Exit.fail(new ListingsDraftOutdated()),
    );
    for (const reader of readers)
      expect(newestFor(sent, reader)?.listings?.[0]?.title).toBe("After");
  });
});
