import { ListingsDocument, Pubkey } from "@linky-fit/linkstr";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import type { KeyValuePort } from "../../platform/ports";
import {
  forgetLegacyPeerListings,
  loadLegacyPeerListings,
  PeerListings,
  peerListingsOfRecords,
} from "./listings";
const me = Pubkey.make(
  "3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d",
);
const alice = Pubkey.make(
  "32e1827635450ebb3c5a7d12c1f8e7b2b514439ac10a67eef3d9fd9c5c68e245",
);
describe("peer listings", () => {
  it("skips undecodable docs and reads/forgets legacy cache", () => {
    expect(
      peerListingsOfRecords(
        [{ reader: me, author: alice, document: "{", publishedAtSec: 100 }],
        me,
      ),
    ).toEqual({});
    const store = new Map<string, string>();
    const kv: KeyValuePort = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
      removeItem: (k) => void store.delete(k),
      keys: () => [...store.keys()],
      trySetItem: (k, v) => (store.set(k, v), true),
    };
    const enc = Schema.encodeSync(
      Schema.fromJsonString(Schema.Record(Pubkey, PeerListings)),
    );
    kv.setItem(
      `linky.listings.peers.v1.${me}`,
      enc({
        [alice]: {
          document: new ListingsDocument({ cash: "want" }),
          updatedAt: 1_754_000_000,
        },
      }),
    );
    expect(loadLegacyPeerListings(kv, me)?.[alice]?.updatedAt).toBe(
      1_754_000_000,
    );
    expect(loadLegacyPeerListings(kv, alice)).toBeNull();
    forgetLegacyPeerListings(kv, me);
    expect(loadLegacyPeerListings(kv, me)).toBeNull();
  });
});
