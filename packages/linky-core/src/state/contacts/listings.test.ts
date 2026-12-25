import { ListingsDocument, Pubkey } from "@linky-fit/linkstr";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import type { KeyValuePort } from "../../platform/ports";
import {
  forgetLegacyPeerListings,
  loadLegacyPeerListings,
  PeerListings,
  peerListingsOfRecords,
  peerListingsReachReader,
  storeListingsReach,
  withStoredPeerListings,
} from "./listings";

const memoryKv = (): KeyValuePort => {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => void store.set(key, value),
    removeItem: (key) => void store.delete(key),
    keys: () => [...store.keys()],
    trySetItem: (key, value) => {
      store.set(key, value);
      return true;
    },
  };
};

const me = Pubkey.make(
  "3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d",
);
const alice = Pubkey.make(
  "32e1827635450ebb3c5a7d12c1f8e7b2b514439ac10a67eef3d9fd9c5c68e245",
);
const wanting = new ListingsDocument({ cash: "want" });

describe("stored peer listings", () => {
  it("leaves out a stored document this release cannot decode", () => {
    expect(
      peerListingsOfRecords(
        [{ reader: me, author: alice, document: "{", publishedAtSec: 100 }],
        me,
      ),
    ).toEqual({});
  });
});

it("keeps a contact who shares nothing yet mutual across restarts, until a newer document says otherwise", () => {
  const kv = memoryKv();
  const reaches = (updatedAt: number) => {
    const entry = withStoredPeerListings(
      {},
      { [alice]: { document: new ListingsDocument({}), updatedAt } },
      kv,
      me,
    )[alice];
    return entry && peerListingsReachReader(entry);
  };
  storeListingsReach(kv, me, alice, { updatedAt: 100, reachesReader: true });
  expect(reaches(100)).toBe(true);
  expect(reaches(200)).toBe(false);
});

describe("legacy peer listings cache", () => {
  it("reads what an older release cached and forgets it", () => {
    const kv = memoryKv();
    const key = `linky.listings.peers.v1.${me}`;
    kv.setItem(
      key,
      Schema.encodeSync(
        Schema.fromJsonString(Schema.Record(Pubkey, PeerListings)),
      )({ [alice]: { document: wanting, updatedAt: 1_754_000_000 } }),
    );
    expect(loadLegacyPeerListings(kv, me)?.[alice]?.updatedAt).toBe(
      1_754_000_000,
    );
    expect(loadLegacyPeerListings(kv, alice)).toBeNull();
    forgetLegacyPeerListings(kv, me);
    expect(loadLegacyPeerListings(kv, me)).toBeNull();
  });
});
