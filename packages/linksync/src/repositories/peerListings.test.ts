import type { Pubkey } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { linkyStore, runNow } from "../testing/linky";
import { makePeerListingsRepository } from "./peerListings";

const me = makeIdentity().pubkey;
const alice = makeIdentity().pubkey;
const bob = makeIdentity().pubkey;
const carol = makeIdentity().pubkey;
const published = (author: Pubkey, publishedAtSec: number) => ({
  reader: me,
  author,
  document: `{"cash":"${publishedAtSec}"}`,
  publishedAtSec,
});

describe("recordAll", () => {
  it("never replaces a document with an older or equally old one, and keeps one row per author across shards", () => {
    const { store } = linkyStore();
    const repository = makePeerListingsRepository(store);
    runNow(
      repository.recordAll([
        published(alice, 100),
        published(bob, 100),
        published(carol, 100),
      ]),
    );
    runNow(store.rotate("peerListings"));
    runNow(
      repository.recordAll([
        published(alice, 99),
        { ...published(bob, 100), document: '{"cash":"other"}' },
        published(carol, 101),
      ]),
    );
    const stored = runNow(repository.ofReader(me));
    expect(stored).toHaveLength(3);
    expect(stored).toEqual(
      expect.arrayContaining([
        published(alice, 100),
        published(bob, 100),
        published(carol, 101),
      ]),
    );
  });

  it("brings back a document whose only visible copy is a tombstone", () => {
    const repository = makePeerListingsRepository(linkyStore().store);
    runNow(repository.recordAll([published(alice, 100)]));
    for (const { id } of runNow(repository.all)) runNow(repository.remove(id));
    runNow(repository.recordAll([published(alice, 100)]));
    expect(runNow(repository.ofReader(me))).toEqual([published(alice, 100)]);
  });
});
