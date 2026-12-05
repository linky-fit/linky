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
import {
  useListingsPublisher,
  useListingsRecipients,
  useListingsWatch,
  usePeerListingsStore,
} from "@linky-fit/linky-core/react/collaboration/listingsSync";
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
  type SettingsRepository,
} from "@linky-fit/linksync";
import { Effect, Layer, Option, Schema, Stream } from "effect";
import { Atom } from "effect/reactivity";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { subscribeAppHidden } from "../platform/appHidden";
import { ListingsSync } from "./ListingsSync";

const DEBOUNCE_MS = 1_500;
/** The shell's network gate: online, in the foreground, identity settled. */
const networkAtom = Atom.make(false);
/** This start's mute list sync for the identity finished. */
const muteListSettledAtom = Atom.make(true);
const LISTINGS_KIND = 34133;

/** An input of the document that may still be loading. */
type Input =
  | "contacts"
  | "listings"
  | "cashIntent"
  | "passOnListings"
  | "proxyPaymentCurrencies"
  | "hiddenListings"
  | "peerListings"
  | "muteList";

/** The store the next registry opens, and the one input whose reads wait for `gate`. */
const fake = vi.hoisted(
  (): {
    store: LinkyStore | null;
    held: string | null;
    gate: Promise<void>;
  } => ({ store: null, held: null, gate: Promise.resolve() }),
);

/** While set, the app leaves the foreground the moment the publisher starts listening for it. */
const leaving = vi.hoisted(() => ({ onSubscribe: false }));

vi.mock("../platform/appHidden", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../platform/appHidden")>();
  return {
    subscribeAppHidden: (listener: () => void) => {
      if (leaving.onSubscribe) listener();
      return actual.subscribeAppHidden(listener);
    },
  };
});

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
  const heldFor = <A, Err>(input: string, read: Effect.Effect<A, Err>) =>
    E.suspend(() =>
      fake.held === input
        ? E.andThen(
            E.promise(() => fake.gate),
            read,
          )
        : read,
    );
  const rowsHeldAs =
    <R extends { readonly all: Effect.Effect<unknown, unknown> }>(
      input: string,
      make: (store: LinkyStore) => R,
    ) =>
    (store: LinkyStore): R => {
      const repository = make(store);
      return { ...repository, all: heldFor(input, repository.all) };
    };
  return {
    ...actual,
    linkyStoreAtom: opened((store) => store),
    contactsRepositoryAtom: opened(
      rowsHeldAs("contacts", linksync.makeContactsRepository),
    ),
    listingsRepositoryAtom: opened(
      rowsHeldAs("listings", linksync.makeListingsRepository),
    ),
    settingsRepositoryAtom: opened((store): SettingsRepository => {
      const settings = linksync.makeSettingsRepository(store);
      return { ...settings, get: (key) => heldFor(key, settings.get(key)) };
    }),
    hiddenListingsRepositoryAtom: opened(
      rowsHeldAs("hiddenListings", linksync.makeHiddenListingsRepository),
    ),
    pinnedListingsRepositoryAtom: opened(linksync.makePinnedListingsRepository),
    peerListingsRepositoryAtom: opened(
      rowsHeldAs("peerListings", linksync.makePeerListingsRepository),
    ),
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

/** Contacts with a group, a block, the user's listings, cash intent and proxy payment currencies, a hide and Bob's stored document, as a hydrated account holds them. */
const seedAccount = async (
  store: LinkyStore,
  kv: KeyValuePort,
  { blockCarol = true, passOn = true, settingsAbsent = false } = {},
) => {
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
  if (blockCarol) blockPubkey(kv, carol.pubkey);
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
  const settings = makeSettingsRepository(store);
  if (!settingsAbsent) {
    await run(settings.set("cashIntent", "offer"));
    await run(settings.set("proxyPaymentCurrencies", ["EUR"]));
  }
  if (!passOn) await run(settings.set("passOnListings", false));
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

/** The Vite app's listings controller, which publishes without waiting for its reads. */
function ViteListingsController() {
  const recipients = useListingsRecipients(me.pubkey);
  usePeerListingsStore(me.pubkey);
  useListingsWatch(recipients);
  useListingsPublisher(me.pubkey, recipients, { subscribeAppHidden });
  return null;
}

/**
 * The shell's listings owner over a seeded account, with the network gate in
 * the test's hand, or the Vite controller with `vite`; `held` keeps one input
 * loading until `release`. A held mute list blocks Carol, as a block made on
 * another device, when it settles.
 */
const mount = async ({
  held,
  vite = false,
  settingsAbsent = false,
}: {
  readonly held?: Input;
  readonly vite?: boolean;
  readonly settingsAbsent?: boolean;
} = {}) => {
  const { store } = makeTestLinkyStore();
  fake.store = store;
  const { ports } = memoryKvPorts();
  await seedAccount(store, ports.kv, {
    blockCarol: held !== "muteList",
    passOn: settingsAbsent || held !== "passOnListings",
    settingsAbsent,
  });
  let release = () => {};
  fake.held = held ?? null;
  fake.gate = new Promise((resolve) => {
    release = resolve;
  });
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
  registry.set(muteListSettledAtom, held !== "muteList");
  function Shell() {
    return (
      <ListingsSync
        networkEnabled={useAtomValue(networkAtom)}
        muteListSettled={useAtomValue(muteListSettledAtom)}
      />
    );
  }
  await render(vite ? <ViteListingsController /> : <Shell />, registry);
  return {
    published,
    subscriptions,
    settings: makeSettingsRepository(store),
    setNetwork: (enabled: boolean) =>
      act(async () => registry.set(networkAtom, enabled)),
    release: () =>
      act(async () => {
        if (held === "muteList") {
          blockPubkey(ports.kv, carol.pubkey);
          registry.set(muteListSettledAtom, true);
        }
        release();
      }),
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

  it.each<Input>([
    "contacts",
    "listings",
    "cashIntent",
    "passOnListings",
    "proxyPaymentCurrencies",
    "hiddenListings",
    "peerListings",
    "muteList",
  ])(
    "publishes nothing while %s is loading, then once the document built from what was read",
    async (held) => {
      const { published, setNetwork, release } = await mount({ held });
      await setNetwork(true);
      await wait(DEBOUNCE_MS + 300);
      expect(listingsEvents(published)).toHaveLength(0);

      await release();
      await expect
        .poll(() => listingsEvents(published).length, { timeout: 5_000 })
        .toBe(1);
      await wait(DEBOUNCE_MS + 300);
      expect(listingsEvents(published)).toHaveLength(1);
      const [event] = listingsEvents(published);
      if (event === undefined) throw new Error("no document");
      expect(event.tags.filter(([name]) => name === "slot")).toHaveLength(2);
      const forBob = await readAs(bob, event);
      expect(forBob.document.cash).toBe("offer");
      expect(forBob.document.proxyPaymentCurrencies).toEqual(["EUR"]);
      expect(titles(forBob.document.listings)).toEqual(["Eggs", "Bike", "Jam"]);
      expect(
        (await readAs(dave, event)).document.passedOn?.map(
          ({ listing }) => listing.title,
        ) ?? [],
      ).toEqual(held === "passOnListings" ? [] : ["Chair"]);
      expect((await readAs(carol, event)).reachesReader).toBe(false);
    },
    20_000,
  );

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

  it("passes the stored documents' listings on when the app leaves the foreground as they are read", async () => {
    const { published, setNetwork, release } = await mount({
      held: "peerListings",
    });
    await setNetwork(true);
    leaving.onSubscribe = true;
    try {
      await release();
    } finally {
      leaving.onSubscribe = false;
    }
    await expect
      .poll(() => listingsEvents(published).length, { timeout: 5_000 })
      .toBeGreaterThan(0);
    const [event] = listingsEvents(published);
    if (event === undefined) throw new Error("no document");
    expect(
      (await readAs(dave, event)).document.passedOn?.map(
        ({ listing }) => listing.title,
      ),
    ).toEqual(["Chair"]);
  });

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

describe("the Vite app's listings controller", () => {
  it.each<Input>(["cashIntent", "passOnListings", "proxyPaymentCurrencies"])(
    "keeps a waiting publish's debounce when %s is read as absent",
    async (held) => {
      const { published, release } = await mount({
        held,
        vite: true,
        settingsAbsent: true,
      });
      await wait(DEBOUNCE_MS - 300);
      await release();
      await wait(700);
      expect(listingsEvents(published)).toHaveLength(1);
    },
    20_000,
  );
});
