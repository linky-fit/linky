import {
  encodeNpub,
  encodeNsec,
  ListingAmount,
  ListingCurrency,
  Listings,
  ListingsDocument,
  LinkstrIdentity,
  NostrTransport,
  type ListingsDraft,
  type ListingsPublishOptions,
  RelayPolicy,
  RelayUrl,
} from "@linky-fit/linkstr";
import { AtomRegistry, useAtomValue } from "@linky-fit/linkstr-react";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  createId,
  hiddenListingIdFor,
  makeContactsRepository,
  makeHiddenListingsRepository,
  makeListingsRepository,
  type Mutation,
} from "@linky-fit/linksync";
import { blockPubkey } from "@linky-fit/linky-core/lib/blockList";
import { LOCAL_HIDDEN_LISTINGS_KEY } from "@linky-fit/linky-core/lib/hiddenListingsMigration";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { peerListingsAtom } from "@linky-fit/linky-core/state/contacts/listings";
import { sessionAtom } from "@linky-fit/linky-core/state/session/session";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import {
  memoryKv,
  signedInSession,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { makeReturningLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { Effect, Exit, Layer, ManagedRuntime } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { ListingsSync } from "./ListingsSync";

const publishListings = vi.hoisted(() =>
  vi.fn<
    (
      draft: ListingsDraft,
      options: ListingsPublishOptions,
    ) => Promise<Exit.Exit<void, unknown>>
  >(),
);
vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({ publishListings }),
}));

const hiddenListeners = vi.hoisted(() => new Set<() => void>());
const hideApp = () => hiddenListeners.forEach((listener) => listener());
vi.mock("../platform/appHidden", () => ({
  subscribeAppHidden: (listener: () => void) => {
    hiddenListeners.add(listener);
    return () => hiddenListeners.delete(listener);
  },
}));

const me = makeIdentity();
const alice = makeIdentity().pubkey;
const bob = makeIdentity().pubkey;

beforeEach(() => {
  vi.useFakeTimers();
  publishListings.mockReset().mockResolvedValue(Exit.void);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const advance = (ms: number) =>
  act(() => vi.advanceTimersByTimeAsync(ms).then(() => {}));

const networkEnabledAtom = Atom.make(true).pipe(Atom.keepAlive);
function Sync() {
  return (
    <ListingsSync
      networkEnabled={useAtomValue(networkEnabledAtom)}
      muteListSettled
    />
  );
}
/** Going to the background tells the listeners and turns the network off at once. */
const goToBackground = (registry: AtomRegistry.AtomRegistry) => {
  hideApp();
  registry.set(networkEnabledAtom, false);
};
const returnToApp = (registry: AtomRegistry.AtomRegistry) =>
  act(async () => registry.set(networkEnabledAtom, true));

const renderSync = async (
  device: ReturnType<typeof makeReturningLinkyStore>,
  stored: Record<string, string> = {},
) => {
  const { kv } = memoryKv(stored);
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts({ kv })],
      [sessionAtom, signedInSession({ nsec: encodeNsec(me.secretKey) })],
      [linkyStoreAtom, AsyncResult.success(device.store)],
    ],
  });
  await render(<Sync />, registry);
  await advance(0);
  return { kv, registry };
};

const familyListing = () => ({
  id: createId<"Listing">(),
  createdAtSec: 1,
  side: "offer" as const,
  title: "Spare room",
  amount: "0",
  currency: "SAT",
  unit: "night",
  audience: JSON.stringify({ kind: "group", group: "family" }),
});

/** A listing of Bob's to pass on, so there is a document to publish even without an own listing. */
const bobsBread = {
  [bob]: {
    document: ListingsDocument.make({
      cash: null,
      listings: [
        {
          id: "bread",
          side: "offer",
          title: "Bread",
          amount: ListingAmount.make("1"),
          currency: ListingCurrency.make("SAT"),
          unit: "piece",
          reach: "network",
        },
      ],
    }),
    updatedAt: 1,
  },
};

/** Alice and Bob in the group, their rows in the retired shard, and a new listing for the group in the newest one. */
const deviceWithGroupListing = () => {
  const device = makeReturningLinkyStore();
  const aliceId = createId<"Contact">();
  const contact = (id: typeof aliceId, npub: string) => ({
    kind: "upsert" as const,
    table: "contact",
    owner: device.retired,
    row: { id, npub, groupName: "family" },
  });
  Effect.runSync(
    device.db.mutate([
      contact(aliceId, encodeNpub(alice)),
      contact(createId<"Contact">(), encodeNpub(bob)),
    ]),
  );
  const listing = familyListing();
  Effect.runSync(makeListingsRepository(device.store).insert(listing));
  /** What another device wrote into the retired shard: Alice left the group. */
  const removeAlice = () =>
    Effect.runSync(
      device.db.mutate([
        {
          kind: "update",
          table: "contact",
          owner: device.retired,
          row: { id: aliceId, groupName: null },
        },
      ]),
    );
  return { ...device, aliceId, listing, removeAlice };
};

it("gives no key to a contact whose removal from the group is still in a retired shard", async () => {
  const device = deviceWithGroupListing();
  await renderSync(device);
  await act(async () => device.hydrate());
  await advance(10_000);
  expect(publishListings).not.toHaveBeenCalled();

  await act(async () => {
    device.removeAlice();
    device.syncRetired();
  });
  await advance(2_000);
  expect(publishListings).toHaveBeenCalledOnce();
  expect(
    publishListings.mock.calls[0]?.[0].audiences.map((a) => a.recipients),
  ).toEqual([[bob]]);
});

it("sends a queued listing at once when the app goes to the background", async () => {
  const device = deviceWithGroupListing();
  const { registry } = await renderSync(device);
  await act(async () => {
    device.hydrate();
    device.syncRetired();
  });
  await advance(100);
  await act(async () => goToBackground(registry));
  expect(publishListings).toHaveBeenCalledOnce();
});

it("hurries a publish under way when the app goes to the background", async () => {
  const device = deviceWithGroupListing();
  const { registry } = await renderSync(device);
  publishListings.mockReturnValue(new Promise(() => {}));
  await act(async () => {
    device.hydrate();
    device.syncRetired();
  });
  await advance(2_000);
  const hurried = vi.fn();
  void publishListings.mock.calls[0]?.[1].hurry?.then(hurried);
  await advance(1_000);
  expect(hurried).not.toHaveBeenCalled();
  await act(async () => goToBackground(registry));
  expect(hurried).toHaveBeenCalledOnce();
});

/** Publishes to a relay that keeps what it gets; answers how many readers each event has. Encoding pauses after every step. */
const publishToRelay = () => {
  const readers: Array<number> = [];
  const relay = RelayUrl.make("wss://relay.test");
  const runtime = ManagedRuntime.make(
    Listings.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          LinkstrIdentity.fromSecretKey(me.secretKey),
          RelayPolicy.fixed({ readRelays: [relay], writeRelays: [relay] }),
          Layer.succeed(NostrTransport, {
            publish: (_relays, { tags }) =>
              Effect.sync(() => {
                readers.push(tags.filter(([tag]) => tag === "slot").length);
                return [{ relay, accepted: true, detail: null }];
              }),
            subscribe: () => Effect.never,
            fetch: () => Effect.die("not under test"),
          }),
        ),
      ),
    ),
  );
  let time = 0;
  vi.spyOn(performance, "now").mockImplementation(() => (time += 20));
  publishListings.mockImplementation((draft, options) =>
    runtime.runPromiseExit(
      Effect.asVoid(
        Effect.flatMap(Listings, (listings) =>
          listings.publish(draft, options),
        ),
      ),
    ),
  );
  return readers;
};

/** A device whose rows tell of a change only a second after it is stored. */
const withLateNotice = (
  device: ReturnType<typeof deviceWithGroupListing>,
): typeof device => ({
  ...device,
  store: {
    ...device.store,
    subscribeTable: (scope, name, listener) =>
      device.store.subscribeTable(
        scope,
        name,
        () => void setTimeout(listener, 1_000),
      ),
  },
});

const untilEncoding = async (
  device: ReturnType<typeof deviceWithGroupListing>,
) => {
  await act(async () => {
    device.hydrate();
    device.syncRetired();
  });
  while (publishListings.mock.calls.length === 0) await advance(1);
};

it.each(["known to the app", "only stored so far"] as const)(
  "sends only the newest draft when it changes during the encoding and the app goes to the background, the change %s",
  async (moment) => {
    const device = withLateNotice(deviceWithGroupListing());
    const readers = publishToRelay();
    const { kv, registry } = await renderSync(device);
    await untilEncoding(device);
    await act(async () => {
      if (moment === "known to the app") blockPubkey(kv, alice);
      else
        Effect.runSync(
          makeContactsRepository(device.store).remove(device.aliceId),
        );
    });
    await act(async () => goToBackground(registry));
    await advance(5_000);
    expect(readers).toEqual([]);
    await returnToApp(registry);
    await advance(5_000);
    expect(readers).toEqual([1]);
  },
);

it("sends nothing any more when the account is left during the encoding", async () => {
  const device = deviceWithGroupListing();
  const readers = publishToRelay();
  const { registry } = await renderSync(device);
  await untilEncoding(device);
  await act(async () => registry.set(sessionAtom, { _tag: "SignedOut" }));
  await advance(5_000);
  expect(readers).toEqual([]);
});

it("sends no queued listing to a contact blocked while the app goes to the background", async () => {
  const device = deviceWithGroupListing();
  const { complete } = device.store;
  let slowCheck = false;
  const store: typeof device.store = {
    ...device.store,
    complete: (scope) =>
      Effect.andThen(
        Effect.promise(async () => {
          if (slowCheck) await new Promise((done) => setTimeout(done, 100));
        }),
        complete(scope),
      ),
  };
  const { kv, registry } = await renderSync({ ...device, store });
  await act(async () => {
    device.hydrate();
    device.syncRetired();
  });
  await advance(100);
  slowCheck = true;
  await act(async () => goToBackground(registry));
  await act(async () => blockPubkey(kv, alice));
  await advance(1_000);
  expect(publishListings).not.toHaveBeenCalled();
  await returnToApp(registry);
  await advance(2_000);
  await advance(1_000);
  expect(publishListings.mock.calls.map(([draft]) => draft.recipients)).toEqual(
    [[bob]],
  );
});

/**
 * A listing queued on a complete device, when an already synced shard with
 * `row` becomes visible just before the app goes to the background; Evolu
 * reports the changed rows later than the pointer that brought them.
 */
const backgroundWithNewShard = async (
  device: ReturnType<typeof deviceWithGroupListing>,
  table: string,
  row: Mutation["row"],
  moment: "before the check" | "during the check" = "before the check",
) => {
  const { complete, subscribeTable } = device.store;
  let duringCheck = () => {};
  const store: typeof device.store = {
    ...device.store,
    complete: (scope) =>
      scope === "peerListings"
        ? Effect.tap(complete(scope), () => Effect.sync(() => duringCheck()))
        : complete(scope),
    subscribeTable: (scope, name, listener) =>
      subscribeTable(scope, name, () => void setTimeout(listener, 1_000)),
  };
  const { registry } = await renderSync({ ...device, store });
  await act(async () => {
    registry.set(peerListingsAtom, bobsBread);
    device.hydrate();
    device.syncRetired();
  });
  await advance(1_100);
  const showShard = () => {
    duringCheck = () => {};
    const above = device.store.shardOwner("contacts", 4);
    device.db.finishSync(above.id);
    Effect.runSync(
      device.db.mutate([{ kind: "upsert", table, owner: above, row }]),
    );
    Effect.runSync(device.store.rotate("contacts"));
  };
  await act(async () => {
    if (moment === "during the check") duringCheck = showShard;
    else showShard();
    goToBackground(registry);
  });
  expect(publishListings).not.toHaveBeenCalled();
  await advance(1_100);
  await returnToApp(registry);
  await advance(2_000);
  expect(publishListings).toHaveBeenCalledOnce();
  return publishListings.mock.calls[0]?.[0];
};

it.each(["before the check", "during the check"] as const)(
  "sends no queued listing to a contact whose removal became visible %s",
  async (moment) => {
    const device = deviceWithGroupListing();
    const draft = await backgroundWithNewShard(
      device,
      "contact",
      { id: device.aliceId, npub: encodeNpub(alice) },
      moment,
    );
    expect(draft?.audiences.map((a) => a.recipients)).toEqual([[bob]]);
  },
);

it("sends no queued listing whose narrower audience just became visible", async () => {
  const device = deviceWithGroupListing();
  const draft = await backgroundWithNewShard(device, "listing", {
    ...device.listing,
    audience: JSON.stringify({ kind: "group", group: "work" }),
  });
  expect(draft?.audiences).toEqual([]);
});

it("does not hide again a listing whose hide another device removed in a retired shard", async () => {
  const device = makeReturningLinkyStore();
  const hidden = makeHiddenListingsRepository(device.store);
  const { kv } = await renderSync(device, {
    [LOCAL_HIDDEN_LISTINGS_KEY]: JSON.stringify([
      `${alice}:bike`,
      `${bob}:lamp`,
    ]),
  });
  await act(async () => device.hydrate());
  await advance(1_000);
  expect(Effect.runSync(hidden.all)).toEqual([]);
  expect(kv.getItem(LOCAL_HIDDEN_LISTINGS_KEY)).not.toBeNull();

  await act(async () => {
    const id = hiddenListingIdFor(alice, "bike");
    Effect.runSync(
      device.db.mutate([
        {
          kind: "update",
          table: "hiddenListing",
          owner: device.retired,
          row: { id, authorPubkey: alice, listingId: "bike", isDeleted: true },
        },
      ]),
    );
    device.syncRetired();
  });
  await advance(1_000);
  expect(Effect.runSync(hidden.all).map(({ listingId }) => listingId)).toEqual([
    "lamp",
  ]);
  expect(kv.getItem(LOCAL_HIDDEN_LISTINGS_KEY)).toBeNull();
});
