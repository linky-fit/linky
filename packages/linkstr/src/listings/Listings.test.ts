import { Effect, Layer, Result, Stream } from "effect";
import type { Event as NostrToolsEvent, Filter } from "nostr-tools";
import { PrivateImage } from "../chat/domain";
import { Pubkey, RelayUrl, UnixSeconds } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import type { InspectorEvent } from "../inspector/events";
import {
  AUTHOR_FILTER_LIMIT,
  REQUEST_FILTER_LIMIT,
} from "../internal/authorChunks";
import { signPlainEvent } from "../internal/plainEvent";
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
  LISTINGS_KIND,
  LISTINGS_MAX_EVENT_BYTES,
} from "./codec";
import {
  emptyListingsDocument,
  isEmptyListingsDocument,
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
import { Listings } from "./Listings";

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

const document = new ListingsDocument({ cash: "offer", listings: [eggs] });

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

/** Every chunk of one publish, signed with the publish's one `created_at`. */
const chunkEvents = (
  author: LinkstrIdentityService,
  recipients: ReadonlyArray<Pubkey>,
  createdAt: number,
  content: ListingsDocument = document,
): Array<SignedPlainEvent> =>
  encodeListingsEvents(
    new ListingsDraft({ document: content, recipients }),
    author.secretKey,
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

  it("shares a mint list alone inside the encrypted document and withdraws it on opt-out", () => {
    const mint = "https://mint.example/issuer";
    const shared = new ListingsDocument({ trustedMints: [mint] });
    expect(isEmptyListingsDocument(shared)).toBe(false);
    const event = listingsEvent(alice, [bob.pubkey], base, shared);
    expect(JSON.stringify(event)).not.toContain(mint);
    expect(documentOf(decodeListingsEvent(event, bob.secretKey))).toEqual(
      shared,
    );
    expect(documentOf(decodeListingsEvent(event, carol.secretKey))).toEqual(
      emptyListingsDocument,
    );
    const withdrawn = listingsEvent(
      alice,
      [bob.pubkey],
      base + 1,
      emptyListingsDocument,
    );
    expect(documentOf(decodeListingsEvent(withdrawn, bob.secretKey))).toEqual(
      emptyListingsDocument,
    );
  });

  it("uses a fresh content key per publish, so a dropped recipient sees the next version as empty", () => {
    const first = listingsEvent(alice, [bob.pubkey, carol.pubkey], base);
    const second = listingsEvent(alice, [bob.pubkey], base + 1);
    expect(first.content).not.toBe(second.content);
    expect(documentOf(decodeListingsEvent(second, carol.secretKey))).toEqual(
      emptyListingsDocument,
    );
    expect(documentOf(decodeListingsEvent(second, bob.secretKey))).toEqual(
      document,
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
    encodeListingsEvents(
      new ListingsDraft({
        document,
        recipients,
        audiences: [
          new ListingsAudience({ listings: [honey], recipients: [bob.pubkey] }),
        ],
      }),
      alice.secretKey,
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
    const expected =
      Math.ceil(
        Math.ceil(new Set(pubkeys).size / AUTHOR_FILTER_LIMIT) /
          REQUEST_FILTER_LIMIT,
      ) * 2;
    yield* eventually(() => subscriptions.length === expected);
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
