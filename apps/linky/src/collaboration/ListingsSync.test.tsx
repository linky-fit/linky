import {
  encodeNpub,
  encodeNsec,
  Listing,
  ListingAmount,
  ListingCurrency,
  Listings,
  ListingsDocument,
  NostrTransport,
  runLinkstr,
  type LinkstrIdentityService,
} from "@linky-fit/linkstr";
import { linkstrConfigAtom, useAtomValue } from "@linky-fit/linkstr-react";
import {
  fakeTransport,
  fakeTransportLayer,
  makeIdentity,
  relayA,
  type FakeSubscription,
  type PublishedEvent,
} from "@linky-fit/linkstr-react/testing";
import { blockPubkey } from "@linky-fit/linky-core/lib/blockList";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import {
  makeTestAppRegistry,
  memoryKvPorts,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import {
  createId,
  makeContactsRepository,
  makeHiddenListingsRepository,
  makeListingsRepository,
  makePeerListingsRepository,
  makeSettingsRepository,
  type LinkyStore,
} from "@linky-fit/linksync";
import { Effect, Layer, Option, Schema, Stream } from "effect";
import { Atom } from "effect/reactivity";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { ListingsSync } from "./ListingsSync";

const DEBOUNCE_MS = 1_500;
/** The shell's network gate: online, in the foreground, identity settled. */
const networkAtom = Atom.make(false);
const LISTINGS_KIND = 34133;

/** The store the next registry opens. */
const fake = vi.hoisted((): { store: LinkyStore | null } => ({
  store: null,
}));

vi.mock("@linky-fit/linky-core/state/session/store", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@linky-fit/linky-core/state/session/store")
    >();
  const { Atom } = await import("effect/reactivity");
  const { Effect: E } = await import("effect");
  const linksync = await import("@linky-fit/linksync");
  const opened = <A,>(make: (store: LinkyStore) => A) =>
    Atom.keepAlive(
      Atom.make(
        E.sync(() => {
          if (fake.store === null) throw new Error("no store");
          return make(fake.store);
        }),
      ),
    );
  return {
    ...actual,
    linkyStoreAtom: opened((store) => store),
    contactsRepositoryAtom: opened(linksync.makeContactsRepository),
    listingsRepositoryAtom: opened(linksync.makeListingsRepository),
    settingsRepositoryAtom: opened(linksync.makeSettingsRepository),
    hiddenListingsRepositoryAtom: opened(linksync.makeHiddenListingsRepository),
    pinnedListingsRepositoryAtom: opened(linksync.makePinnedListingsRepository),
    peerListingsRepositoryAtom: opened(linksync.makePeerListingsRepository),
  };
});

const me = makeIdentity();
const bob = makeIdentity();
const carol = makeIdentity();
const dave = makeIdentity();

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);
const wait = (ms: number) =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

const listingsEvents = (published: ReadonlyArray<PublishedEvent>) =>
  published.filter((event) => event.kind === LISTINGS_KIND);

const listingsWatches = (subscriptions: ReadonlyArray<FakeSubscription>) =>
  subscriptions.filter((subscription) =>
    subscription.filters.some((filter) =>
      filter.kinds?.includes(LISTINGS_KIND),
    ),
  );

const watchedAuthors = (subscriptions: ReadonlyArray<FakeSubscription>) =>
  [
    ...new Set(
      listingsWatches(subscriptions).flatMap((subscription) =>
        subscription.filters.flatMap((filter) => filter.authors ?? []),
      ),
    ),
  ].sort();

/** The document `event` holds as `reader` decrypts it through their key slot. */
const readAs = async (
  reader: LinkstrIdentityService,
  event: PublishedEvent,
) => {
  const transport = fakeTransport([], []);
  const head = await runLinkstr(
    {
      secretKey: reader.secretKey,
      readRelays: [relayA],
      writeRelays: [relayA],
      transport: Layer.succeed(NostrTransport, {
        ...transport,
        subscribe: (_relay, _filters, onEvent, options) =>
          Effect.suspend(() => {
            onEvent(event);
            options?.onEose?.();
            return Effect.never;
          }),
      }),
    },
    Effect.scoped(
      Effect.flatMap(Listings, (listings) =>
        Effect.flatMap(listings.watch([me.pubkey]), Stream.runHead),
      ),
    ),
  );
  return Option.getOrThrow(head);
};

const titles = (listings: ReadonlyArray<Pick<Listing, "title">>) =>
  listings.map(({ title }) => title);

const peerListing = (id: string, title: string, network: boolean) =>
  new Listing({
    id,
    side: "offer",
    title,
    amount: ListingAmount.make("10"),
    currency: ListingCurrency.make("CZK"),
    unit: "piece",
    ...(network ? { reach: "network" as const } : {}),
  });

const encodeDocument = Schema.encodeSync(
  Schema.fromJsonString(ListingsDocument),
);

/** Contacts with a group, a block, the user's listings and cash intent, a hide and Bob's stored document, as a hydrated account holds them. */
const seedAccount = async (store: LinkyStore, kv: KeyValuePort) => {
  const contacts = makeContactsRepository(store);
  for (const [identity, groupName] of [
    [bob, "Family"],
    [carol, null],
    [dave, null],
  ] as const)
    await run(
      contacts.insert({
        id: createId<"Contact">(),
        npub: encodeNpub(identity.pubkey),
        ...(groupName ? { groupName } : {}),
      }),
    );
  blockPubkey(kv, carol.pubkey);
  const listings = makeListingsRepository(store);
  const listing = (
    title: string,
    createdAtSec: number,
    extra: { audience?: string; pausedAtSec?: number } = {},
  ) =>
    run(
      listings.insert({
        id: createId<"Listing">(),
        createdAtSec,
        side: "offer",
        title,
        amount: "90",
        currency: "CZK",
        unit: "piece",
        ...extra,
      }),
    );
  await listing("Eggs", 1);
  await listing("Bike", 2, { audience: '{"kind":"network"}' });
  await listing("Jam", 3, { audience: '{"kind":"group","group":"Family"}' });
  await listing("Lamp", 4, { pausedAtSec: 5 });
  await run(makeSettingsRepository(store).set("cashIntent", "offer"));
  await run(
    makePeerListingsRepository(store).record({
      reader: me.pubkey,
      author: bob.pubkey,
      document: encodeDocument(
        new ListingsDocument({
          cash: null,
          listings: [
            peerListing("chair", "Chair", true),
            peerListing("rug", "Rug", true),
            peerListing("cup", "Cup", false),
          ],
        }),
      ),
      publishedAtSec: 100,
    }),
  );
  await run(
    makeHiddenListingsRepository(store).setHidden(bob.pubkey, "rug", true),
  );
};

/** The shell's listings owner over a seeded account, with the network gate in the test's hand. */
const mount = async () => {
  const { store } = makeTestLinkyStore();
  fake.store = store;
  const { ports } = memoryKvPorts();
  await seedAccount(store, ports.kv);
  const published: Array<PublishedEvent> = [];
  const subscriptions: Array<FakeSubscription> = [];
  const registry = makeTestAppRegistry({
    ports,
    session: signedInSession({ nsec: encodeNsec(me.secretKey) }),
  });
  registry.set(linkstrConfigAtom, {
    secretKey: me.secretKey,
    readRelays: [relayA],
    writeRelays: [relayA],
    transport: fakeTransportLayer(published, subscriptions),
  });
  function Shell() {
    return <ListingsSync networkEnabled={useAtomValue(networkAtom)} />;
  }
  await render(<Shell />, registry);
  return {
    published,
    subscriptions,
    settings: makeSettingsRepository(store),
    setNetwork: (enabled: boolean) =>
      act(async () => registry.set(networkAtom, enabled)),
  };
};

describe("the shell's listings owner", () => {
  it("publishes the document once the network is on, with the same recipients, audiences and passed-on listings the Vite controller builds", async () => {
    const { published, subscriptions, setNetwork } = await mount();
    await wait(DEBOUNCE_MS + 300);
    expect(listingsEvents(published)).toHaveLength(0);
    expect(listingsWatches(subscriptions)).toHaveLength(0);

    await setNetwork(true);
    await expect
      .poll(() => listingsEvents(published).length, { timeout: 5_000 })
      .toBe(1);
    const [event] = listingsEvents(published);
    if (event === undefined) throw new Error("no document");
    // Bob and Dave hold a slot; Carol is blocked; one part carries the group's listing.
    expect(event.tags.filter(([name]) => name === "slot")).toHaveLength(2);
    expect(event.tags.filter(([name]) => name === "part")).toHaveLength(1);
    expect(watchedAuthors(subscriptions)).toEqual(
      [bob.pubkey, dave.pubkey].sort(),
    );

    const forBob = await readAs(bob, event);
    expect(forBob.document.cash).toBe("offer");
    expect(titles(forBob.document.listings)).toEqual(["Eggs", "Bike", "Jam"]);
    const forDave = await readAs(dave, event);
    expect(titles(forDave.document.listings)).toEqual(["Eggs", "Bike"]);
    // Bob's network listings travel on to Dave, never the hidden one.
    expect(
      forDave.document.passedOn?.map(({ author, listing }) => [
        author,
        listing.title,
      ]),
    ).toEqual([[bob.pubkey, "Chair"]]);
    expect((await readAs(carol, event)).reachesReader).toBe(false);
  });

  it("watches the documents again on every return to the foreground and publishes again only when something changed", async () => {
    const { published, subscriptions, settings, setNetwork } = await mount();
    await setNetwork(true);
    await expect
      .poll(() => listingsEvents(published).length, { timeout: 5_000 })
      .toBe(1);
    const firstWatch = listingsWatches(subscriptions)[0];

    await setNetwork(false);
    expect(listingsWatches(subscriptions)).toHaveLength(0);
    await setNetwork(true);
    await expect
      .poll(() => listingsWatches(subscriptions).length)
      .toBeGreaterThan(0);
    expect(listingsWatches(subscriptions)[0]).not.toBe(firstWatch);
    await wait(DEBOUNCE_MS + 300);
    expect(listingsEvents(published)).toHaveLength(1);

    await setNetwork(false);
    await run(settings.set("cashIntent", "want"));
    await wait(DEBOUNCE_MS + 300);
    expect(listingsEvents(published)).toHaveLength(1);
    await setNetwork(true);
    await expect
      .poll(() => listingsEvents(published).length, { timeout: 5_000 })
      .toBe(2);
    const latest = listingsEvents(published)[1];
    if (latest === undefined) throw new Error("no document");
    expect((await readAs(bob, latest)).document.cash).toBe("want");
  }, 20_000);

  it("sends a waiting publish at once when the app leaves the foreground, before the network gate closes", async () => {
    const { published, settings, setNetwork } = await mount();
    await setNetwork(true);
    await expect
      .poll(() => listingsEvents(published).length, { timeout: 5_000 })
      .toBe(1);
    await run(settings.set("cashIntent", "want"));
    await wait(100);
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await setNetwork(false);
    await expect
      .poll(() => listingsEvents(published).length, { timeout: 500 })
      .toBe(2);
    visibility.mockRestore();
  }, 20_000);
});
