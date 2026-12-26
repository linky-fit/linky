import { ListingsDocument, Pubkey } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  createLinkyStore,
  makePeerListingsRepository,
  peerListingsIdFor,
  ShardDbError,
  type LinkyDbSchema,
  type PeerListingsRecord,
  type ShardDb,
} from "@linky-fit/linksync";
import { Effect, Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { KeyValuePort } from "../../platform/ports";
import { makeTestLinkyStore } from "../../testing/linkyStore";
import {
  forgetLegacyPeerListings,
  loadLegacyPeerListings,
  PeerListings,
  peerListingsOfRecords,
  peerListingsReachReader,
  storeListingsReach,
  storePeerListings,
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
const bob = makeIdentity().pubkey;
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

describe("storing documents that arrive together", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const published = (
    author: Pubkey,
    publishedAtSec: number,
  ): PeerListingsRecord => ({
    reader: me,
    author,
    document: `{"cash":null,"listings":[],"at":${publishedAtSec}}`,
    publishedAtSec,
  });

  const device = (change: (db: ShardDb<LinkyDbSchema>) => object) => {
    const { appOwner, db } = makeTestLinkyStore();
    const store = createLinkyStore({ ...db, ...change(db) }, appOwner);
    const repository = makePeerListingsRepository(store);
    return {
      store: (...writes: ReadonlyArray<PeerListingsRecord>) =>
        Effect.runPromise(
          storePeerListings(writes, {
            repository,
            complete: Effect.succeed(true),
          }),
        ),
      stored: () => Effect.runPromise(repository.ofReader(me)),
    };
  };

  it("stores every other document when the database refuses one", async () => {
    const refused = peerListingsIdFor(me, alice);
    const { store, stored } = device((db) => ({
      mutate: (mutations: Parameters<typeof db.mutate>[0]) =>
        mutations.some(({ row }) => row.id === refused)
          ? Effect.fail(
              new ShardDbError({ table: "peerListings", message: "refused" }),
            )
          : db.mutate(mutations),
    }));
    const notStored = await store(published(alice, 100), published(bob, 100));
    expect(notStored.map(({ author }) => author)).toEqual([alice]);
    expect(await stored()).toEqual([published(bob, 100)]);
  });

  it("gives up a write that never returns, and it cannot replace a newer document once it does return", async () => {
    vi.useFakeTimers();
    let answer = () => {};
    let hangs = true;
    const { store, stored } = device((db) => ({
      readCopies: (...args: Parameters<typeof db.readCopies>) => {
        if (!hangs) return db.readCopies(...args);
        hangs = false;
        return Effect.andThen(
          Effect.promise(() => new Promise<void>((done) => (answer = done))),
          db.readCopies(...args),
        );
      },
    }));
    const hung = store(published(alice, 100));
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await hung).map(({ author }) => author)).toEqual([alice]);
    expect(await store(published(alice, 200))).toEqual([]);
    answer();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await stored()).toEqual([published(alice, 200)]);
  });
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
