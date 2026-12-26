import { ListingsDocument } from "@linky-fit/linkstr";
import { AtomRegistry } from "@linky-fit/linkstr-react";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  createLinkyStore,
  makePeerListingsRepository,
  peerListingsIdFor,
} from "@linky-fit/linksync";
import { usePeerListingsStore } from "@linky-fit/linky-core/react/collaboration/listingsSync";
import { peerListingsAtom } from "@linky-fit/linky-core/state/contacts/listings";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import { testPlatformPorts } from "@linky-fit/linky-core/testing/appRegistry";
import {
  makeReturningLinkyStore,
  makeTestLinkyStore,
} from "@linky-fit/linky-core/testing/linkyStore";
import { Effect } from "effect";
import { AsyncResult } from "effect/reactivity";
import { act } from "react";
import { expect, it, vi } from "vitest";
import { render, settle } from "../../test/render";

const me = makeIdentity().pubkey;
const alice = makeIdentity().pubkey;
const bob = makeIdentity().pubkey;

function Sync() {
  usePeerListingsStore(me);
  return null;
}

it("stores no older document over the newer one a retired shard still brings", async () => {
  const documentAt = (publishedAtSec: number) => ({
    kind: "upsert" as const,
    table: "peerListings",
    row: {
      id: peerListingsIdFor(me, alice),
      readerPubkey: me,
      authorPubkey: alice,
      document: "{}",
      publishedAtSec,
    },
  });
  const device = makeReturningLinkyStore("peerListings", (owner) => [
    { ...documentAt(100), owner },
  ]);
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts()],
      [linkyStoreAtom, AsyncResult.success(device.store)],
    ],
  });
  await render(<Sync />, registry);
  await act(async () => device.hydrate());
  await settle();
  await act(async () =>
    registry.set(peerListingsAtom, {
      [alice]: {
        document: ListingsDocument.make({ cash: null, listings: [] }),
        updatedAt: 150,
      },
    }),
  );
  await settle();
  await act(async () => {
    Effect.runSync(
      device.db.mutate([{ ...documentAt(200), owner: device.retired }]),
    );
    device.syncRetired();
  });
  await settle();
  expect(
    Effect.runSync(makePeerListingsRepository(device.store).all).map(
      (row) => row.publishedAtSec,
    ),
  ).toEqual([200]);
});

it("stores a later arrival even if the previous author never finishes", async () => {
  const { appOwner, db } = makeTestLinkyStore();
  const stalled = peerListingsIdFor(me, alice);
  const store = createLinkyStore(
    {
      ...db,
      mutate: (rows) =>
        rows.some(({ row }) => row.id === stalled)
          ? Effect.never
          : db.mutate(rows),
    },
    appOwner,
  );
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts()],
      [linkyStoreAtom, AsyncResult.success(store)],
    ],
  });
  const doc = {
    document: ListingsDocument.make({ cash: null, listings: [] }),
    updatedAt: 100,
  };
  await render(<Sync />, registry);
  await settle();
  vi.useFakeTimers();
  try {
    await act(async () => registry.set(peerListingsAtom, { [alice]: doc }));
    await act(async () =>
      registry.set(peerListingsAtom, { [alice]: doc, [bob]: { ...doc } }),
    );
    await act(async () => vi.advanceTimersByTimeAsync(31_000));
  } finally {
    vi.useRealTimers();
  }
  await settle();
  expect(
    Effect.runSync(makePeerListingsRepository(store).ofReader(me)).map(
      (r) => r.author,
    ),
  ).toEqual([bob]);
});

it("stores a document that arrives while another one is being written", async () => {
  const { appOwner, db } = makeTestLinkyStore();
  let answerFirst = () => {};
  let writes = 0;
  const store = createLinkyStore(
    {
      ...db,
      // The rows show the write before its answer comes, as in Evolu.
      mutate: (mutations) => {
        writes += 1;
        return writes === 1
          ? Effect.andThen(
              db.mutate(mutations),
              Effect.promise(
                () => new Promise<void>((done) => (answerFirst = done)),
              ),
            )
          : db.mutate(mutations);
      },
    },
    appOwner,
  );
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts()],
      [linkyStoreAtom, AsyncResult.success(store)],
    ],
  });
  const read = (updatedAt: number) => ({
    document: ListingsDocument.make({ cash: null, listings: [] }),
    updatedAt,
  });
  await render(<Sync />, registry);
  await settle();
  await act(async () => registry.set(peerListingsAtom, { [alice]: read(100) }));
  await settle();
  await act(async () =>
    registry.set(peerListingsAtom, { [alice]: read(200), [bob]: read(150) }),
  );
  await settle();
  await act(async () => answerFirst());
  await settle();
  expect(
    Effect.runSync(makePeerListingsRepository(store).all)
      .map((row) => row.publishedAtSec)
      .sort(),
  ).toEqual([150, 200]);
});
