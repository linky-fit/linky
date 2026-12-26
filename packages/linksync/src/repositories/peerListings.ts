import { PositiveInt, sqliteTrue } from "@evolu/common";
import { NonEmptyString, NonEmptyString100 } from "@linky-fit/domain";
import { Pubkey } from "@linky-fit/linkstr";
import { Effect, Option, Schema } from "effect";
import type { Row, RowWrite, ShardDbError } from "../core";
import { peerListingsIdFor } from "../model/ids";
import type { LinkyDbSchema } from "../model/schema";
import type { LinkyStore } from "../model/store";
import {
  domainTableRepository,
  type DomainRow,
  type DomainTableRepository,
} from "./domainRepository";

export type PeerListingsStoredRow = DomainRow<LinkyDbSchema["peerListings"]>;

/** One author's newest listings document as one of the user's identities read it. */
export interface PeerListingsRecord {
  readonly reader: Pubkey;
  readonly author: Pubkey;
  /** The document JSON, for the consumer to validate. */
  readonly document: string;
  readonly publishedAtSec: number;
}

const decodePubkey = Schema.decodeUnknownOption(Pubkey);

const records = new WeakMap<PeerListingsStoredRow, PeerListingsRecord | null>();

/** The record of a row, or null while the row is still arriving column by column; one row object always gives the same record. */
export const normalizePeerListings = (
  row: PeerListingsStoredRow,
): PeerListingsRecord | null => {
  const known = records.get(row);
  if (known !== undefined) return known;
  const record = decodePeerListings(row);
  records.set(row, record);
  return record;
};

const decodePeerListings = (
  row: PeerListingsStoredRow,
): PeerListingsRecord | null => {
  const reader = decodePubkey(row.readerPubkey);
  const author = decodePubkey(row.authorPubkey);
  if (
    Option.isNone(reader) ||
    Option.isNone(author) ||
    row.document === null ||
    row.publishedAtSec === null
  ) {
    return null;
  }
  return {
    reader: reader.value,
    author: author.value,
    document: row.document,
    publishedAtSec: row.publishedAtSec,
  };
};

export interface PeerListingsRepository extends DomainTableRepository<
  LinkyDbSchema["peerListings"]
> {
  /** The documents `reader` read, one per author. */
  readonly ofReader: (
    reader: Pubkey,
  ) => Effect.Effect<ReadonlyArray<PeerListingsRecord>>;
  /**
   * Stores each document published strictly later than its stored copy, with
   * one read, one all-or-nothing write and one rotation check; an unchanged
   * document only moves the time. Give each author once.
   */
  readonly recordAll: (
    records: ReadonlyArray<PeerListingsRecord>,
  ) => Effect.Effect<void, ShardDbError>;
}

/** Others' listings documents, kept until a newer one replaces them, in the `peerListings` scope. */
export const makePeerListingsRepository = (
  store: LinkyStore,
): PeerListingsRepository => {
  const table = domainTableRepository(store, "peerListings", "peerListings");
  return {
    ...table,
    ofReader: (reader) =>
      Effect.map(table.all, (rows) =>
        rows.flatMap((row) => {
          const record = normalizePeerListings(row);
          return record !== null && record.reader === reader ? [record] : [];
        }),
      ),
    recordAll: (records) =>
      Effect.gen(function* () {
        const incoming = records.map((record) => ({
          ...record,
          id: peerListingsIdFor(record.reader, record.author),
        }));
        const newest = new Map<string, Row<LinkyDbSchema["peerListings"]>>();
        for (const copy of yield* store.copiesOfIds(
          "peerListings",
          "peerListings",
          incoming.map(({ id }) => id),
        ))
          if (!newest.has(copy.id)) newest.set(copy.id, copy);
        const writes: Array<RowWrite<LinkyDbSchema["peerListings"]>> = [];
        for (const { id, reader, author, ...published } of incoming) {
          const document = NonEmptyString.orThrow(published.document);
          const publishedAtSec = PositiveInt.orThrow(published.publishedAtSec);
          const stored = newest.get(id);
          if (stored === undefined || stored.isDeleted === sqliteTrue)
            writes.push({
              kind: "insert",
              row: {
                id,
                readerPubkey: NonEmptyString100.orThrow(reader),
                authorPubkey: NonEmptyString100.orThrow(author),
                document,
                publishedAtSec,
              },
              revive: true,
            });
          else if ((stored.publishedAtSec ?? 0) < publishedAtSec)
            writes.push({
              kind: "update",
              id,
              patch:
                stored.document === document
                  ? { publishedAtSec }
                  : { document, publishedAtSec },
            });
        }
        if (writes.length === 0) return;
        yield* store.write("peerListings", "peerListings", writes);
        yield* table.maybeRotate;
      }),
  };
};
