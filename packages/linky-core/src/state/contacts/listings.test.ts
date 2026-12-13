import { ListingsDocument, Pubkey } from "@linky-fit/linkstr";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { memoryKv } from "../../testing/index";
import * as Conta from "../contacts";
const me = Pubkey.make(
  "3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d",
);
const alice = Pubkey.make(
  "32e1827635450ebb3c5a7d12c1f8e7b2b514439ac10a67eef3d9fd9c5c68e245",
);
describe("peer listings", () => {
  it("skips undecodable docs and reads/forgets legacy cache", () => {
    const rec = {
      reader: me,
      author: alice,
      document: "{",
      publishedAtSec: 100,
    };
    expect(Conta.peerListingsOfRecords([rec], me)).toEqual({});
    const { kv } = memoryKv();
    const enc = Schema.encodeSync(
      Schema.fromJsonString(Schema.Record(Pubkey, Conta.PeerListings)),
    );
    const doc = new ListingsDocument({ cash: "want" });
    kv.setItem(
      `linky.listings.peers.v1.${me}`,
      enc({ [alice]: { document: doc, updatedAt: 1_754_000_000 } }),
    );
    expect(Conta.loadLegacyPeerListings(kv, me)?.[alice]?.updatedAt).toBe(
      1_754_000_000,
    );
    expect(Conta.loadLegacyPeerListings(kv, alice)).toBeNull();
    Conta.forgetLegacyPeerListings(kv, me);
    expect(Conta.loadLegacyPeerListings(kv, me)).toBeNull();
  });
});
