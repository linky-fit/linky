import {
  encodeNpub,
  encodeNsec,
  ListingAmount,
  ListingCurrency,
  ListingsDocument,
  type ListingsDraft,
} from "@linky-fit/linkstr";
import { AtomRegistry, useAtomValue } from "@linky-fit/linkstr-react";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  createId,
  hiddenListingIdFor,
  makeHiddenListingsRepository,
  makeListingsRepository,
  type Mutation,
} from "@linky-fit/linksync";
import { blockPubkey } from "@linky-fit/linky-core/lib/blockList";
import { LOCAL_HIDDEN_LISTINGS_KEY } from "@linky-fit/linky-core/lib/hiddenListingsMigration";
import { SYNC_WAIT_NOTICE_MS } from "@linky-fit/linky-core/react/useLinksync";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { peerListingsAtom } from "@linky-fit/linky-core/state/contacts/listings";
import { sessionAtom } from "@linky-fit/linky-core/state/session/session";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import { toastsAtom } from "@linky-fit/linky-core/state/shell/toasts";
import {
  memoryKv,
  signedInSession,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { makeReturningLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { Effect, Exit } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { ListingsSync } from "./ListingsSync";

const publishListings = vi.hoisted(() =>
  vi.fn<(draft: ListingsDraft) => Promise<Exit.Exit<void>>>(),
);
vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({ publishListings }),
}));

let hideApp = () => {};
vi.mock("../platform/appHidden", () => ({
  subscribeAppHidden: (listener: () => void) => {
    hideApp = listener;
    return () => {
      hideApp = () => {};
    };
  },
}));

const me = makeIdentity();
const alice = makeIdentity().pubkey;
const bob = makeIdentity().pubkey;

beforeEach(() => {
  vi.useFakeTimers();
  publishListings.mockReset().mockResolvedValue(Exit.void);
});
afterEach(() => vi.useRealTimers());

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
  networkEnabled = true,
) => {
  const { kv } = memoryKv(stored);
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts({ kv })],
      [sessionAtom, signedInSession({ nsec: encodeNsec(me.secretKey) })],
      [linkyStoreAtom, AsyncResult.success(device.store)],
      [networkEnabledAtom, networkEnabled],
    ],
  });
  const toastIds = new Set<string>();
  registry.subscribe(toastsAtom, (toasts) =>
    toasts.forEach(({ id }) => toastIds.add(id)),
  );
  await render(<Sync />, registry);
  await advance(0);
  return { kv, registry, toastIds };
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

const bobsBread = (updatedAt: number) => ({
  [bob]: {
    document: ListingsDocument.make({
      cash: null,
      listings: [
        {
          id: `bread-${updatedAt}`,
          side: "offer",
          title: "Bread",
          amount: ListingAmount.make("1"),
          currency: ListingCurrency.make("SAT"),
          unit: "piece",
          reach: "network",
        },
      ],
    }),
    updatedAt,
  },
});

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

it("tells the user when a retired shard holds a listing back for long, and publishes nothing", async () => {
  const device = deviceWithGroupListing();
  const { registry } = await renderSync(device);
  await act(async () => device.hydrate());
  await advance(SYNC_WAIT_NOTICE_MS - 1_000);
  expect(registry.get(toastsAtom)).toEqual([]);
  await advance(2_000);
  expect(registry.get(toastsAtom)).toHaveLength(1);
  await advance(10 * 60_000);
  expect(publishListings).not.toHaveBeenCalled();
});

it("tells the user of one long wait although contacts' listings keep changing and other data syncs", async () => {
  const device = deviceWithGroupListing();
  const { registry, toastIds } = await renderSync(device);
  await act(async () => device.hydrate());
  for (let updatedAt = 1; updatedAt <= 6; updatedAt += 1) {
    await act(async () => registry.set(peerListingsAtom, bobsBread(updatedAt)));
    await act(async () =>
      device.db.finishSync(device.store.shardOwner("messages", updatedAt).id),
    );
    await advance(10_000);
  }
  expect(toastIds.size).toBe(1);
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

it("sends no queued listing when a rotation arrives just before the app goes to the background", async () => {
  const device = deviceWithGroupListing();
  const { registry } = await renderSync(device);
  await act(async () => {
    device.hydrate();
    device.syncRetired();
  });
  await advance(100);
  await act(async () => {
    Effect.runSync(device.store.rotate("contacts"));
    goToBackground(registry);
  });
  await advance(5_000);
  await returnToApp(registry);
  await advance(5_000);
  expect(publishListings).not.toHaveBeenCalled();
  await act(async () => device.syncRetired());
  await advance(2_000);
  expect(publishListings).toHaveBeenCalledOnce();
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
    registry.set(peerListingsAtom, bobsBread(1));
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

it("passes on no contact's listing whose hide just became visible", async () => {
  const device = deviceWithGroupListing();
  const draft = await backgroundWithNewShard(device, "hiddenListing", {
    id: hiddenListingIdFor(bob, "bread-1"),
    authorPubkey: bob,
    listingId: "bread-1",
  });
  expect(draft?.document.passedOn).toBeUndefined();
});

it("tells the user of a held listing for a group whose members have not arrived", async () => {
  const device = makeReturningLinkyStore();
  Effect.runSync(makeListingsRepository(device.store).insert(familyListing()));
  const { registry } = await renderSync(device);
  await act(async () => device.hydrate());
  await advance(SYNC_WAIT_NOTICE_MS + 1_000);
  expect(registry.get(toastsAtom)).toHaveLength(1);
});

it("tells the user so while the device is offline too", async () => {
  const device = deviceWithGroupListing();
  const { registry } = await renderSync(device, {}, false);
  await act(async () => device.hydrate());
  await advance(SYNC_WAIT_NOTICE_MS + 1_000);
  expect(registry.get(toastsAtom)).toHaveLength(1);
  await act(async () => device.syncRetired());
  await advance(10_000);
  expect(publishListings).not.toHaveBeenCalled();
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

it("stops importing hides when a new shard appears between two, and keeps the rest until it synced", async () => {
  const device = makeReturningLinkyStore();
  const hidden = makeHiddenListingsRepository(device.store);
  const { insert } = device.store;
  let afterFirstHide = () => {
    Effect.runSync(device.store.rotate("contacts"));
  };
  const store: typeof device.store = {
    ...device.store,
    insert: (scope, table, row, options) =>
      Effect.tap(insert(scope, table, row, options), () =>
        Effect.sync(() => {
          if (table !== "hiddenListing") return;
          afterFirstHide();
          afterFirstHide = () => {};
        }),
      ),
  };
  const { kv } = await renderSync(
    { ...device, store },
    {
      [LOCAL_HIDDEN_LISTINGS_KEY]: JSON.stringify([
        `${bob}:lamp`,
        `${alice}:bike`,
      ]),
    },
  );
  await act(async () => {
    device.hydrate();
    device.syncRetired();
  });
  await advance(1_000);
  expect(Effect.runSync(hidden.all).map(({ listingId }) => listingId)).toEqual([
    "lamp",
  ]);
  expect(kv.getItem(LOCAL_HIDDEN_LISTINGS_KEY)).not.toBeNull();

  await act(async () => device.syncRetired());
  await advance(1_000);
  expect(Effect.runSync(hidden.all)).toHaveLength(2);
  expect(kv.getItem(LOCAL_HIDDEN_LISTINGS_KEY)).toBeNull();
});
