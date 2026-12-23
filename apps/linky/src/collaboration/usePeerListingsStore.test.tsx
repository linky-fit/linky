import { ListingsDocument } from "@linky-fit/linkstr";
import { AtomRegistry } from "@linky-fit/linkstr-react";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  makePeerListingsRepository,
  peerListingsIdFor,
} from "@linky-fit/linksync";
import { usePeerListingsStore } from "@linky-fit/linky-core/react/collaboration/listingsSync";
import { peerListingsAtom } from "@linky-fit/linky-core/state/contacts/listings";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import { testPlatformPorts } from "@linky-fit/linky-core/testing/appRegistry";
import { makeReturningLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { Effect } from "effect";
import { AsyncResult } from "effect/reactivity";
import { act } from "react";
import { expect, it } from "vitest";
import { render, settle } from "../../test/render";

const me = makeIdentity().pubkey;
const alice = makeIdentity().pubkey;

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
