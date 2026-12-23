import { ListingsDocument, type Pubkey } from "@linky-fit/linkstr";
import { AtomRegistry } from "@linky-fit/linkstr-react";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  makePeerListingsRepository,
  peerListingsIdFor,
} from "@linky-fit/linksync";
import { usePeerListingsStore } from "@linky-fit/linky-core/react/collaboration/listingsSync";
import {
  peerListingsAtom,
  peerListingsStoredReadAtom,
} from "@linky-fit/linky-core/state/contacts/listings";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import { testPlatformPorts } from "@linky-fit/linky-core/testing/appRegistry";
import {
  makeReturningLinkyStore,
  makeTestLinkyStore,
} from "@linky-fit/linky-core/testing/linkyStore";
import { Effect } from "effect";
import { AsyncResult } from "effect/reactivity";
import { act, useEffect, useState } from "react";
import { expect, it } from "vitest";
import { render, settle, unmountAll } from "../../test/render";

const me = makeIdentity().pubkey;
const other = makeIdentity().pubkey;
const alice = makeIdentity().pubkey;

let switchTo: (pubkey: Pubkey) => void;
function Sync() {
  const [pubkey, setPubkey] = useState(me);
  useEffect(() => {
    switchTo = setPubkey;
  }, []);
  usePeerListingsStore(pubkey);
  return null;
}

/** The sync over a store holding Alice's document for `me`, and how many documents were shown each time the atom said they were read. */
const renderSync = async () => {
  const { store } = makeTestLinkyStore();
  const storeDocument = (publishedAtSec: number) =>
    Effect.runPromise(
      makePeerListingsRepository(store).record({
        reader: me,
        author: alice,
        document: JSON.stringify({ cash: "offer" }),
        publishedAtSec,
      }),
    );
  await storeDocument(100);
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts()],
      [linkyStoreAtom, AsyncResult.success(store)],
    ],
  });
  const shownWhenRead: number[] = [];
  registry.subscribe(peerListingsStoredReadAtom, (read) => {
    if (read)
      shownWhenRead.push(Object.keys(registry.get(peerListingsAtom)).length);
  });
  expect(registry.get(peerListingsStoredReadAtom)).toBe(false);
  await render(<Sync />, registry);
  await settle();
  return { registry, shownWhenRead, storeDocument };
};

it("says the stored listings were read only once they are shown", async () => {
  const { registry, shownWhenRead } = await renderSync();
  expect(shownWhenRead).toEqual([1]);
  await unmountAll();
  expect(registry.get(peerListingsStoredReadAtom)).toBe(false);
});

it("does not go back to unread while a newer stored document is merged", async () => {
  const { registry, storeDocument } = await renderSync();
  const reads: boolean[] = [];
  registry.subscribe(peerListingsStoredReadAtom, (read) => reads.push(read));
  await act(() => storeDocument(200));
  await settle();
  expect(registry.get(peerListingsAtom)[alice]?.updatedAt).toBe(200);
  expect(reads).toEqual([]);
});

it("says so again after a switch to another identity", async () => {
  const { registry, shownWhenRead } = await renderSync();
  await act(async () => switchTo(other));
  await settle();
  expect(shownWhenRead).toHaveLength(2);
  expect(registry.get(peerListingsStoredReadAtom)).toBe(true);
});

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
