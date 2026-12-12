import {
  isEmptyListingsDocument,
  ListingsDocument,
  Pubkey,
} from "@linky-fit/linkstr";
import type { PeerListingsRecord } from "@linky-fit/linksync";
import { Option, Schema } from "effect";
import type { KeyValuePort } from "../../platform/ports";
import { keep } from "../platform";
export const PeerListings = Schema.Struct({
  document: ListingsDocument,
  updatedAt: Schema.Int,
  reachesReader: Schema.optionalKey(Schema.Boolean),
});
export type PeerListings = typeof PeerListings.Type;
export const peerListingsReachReader = ({
  document,
  reachesReader,
}: PeerListings): boolean =>
  reachesReader ??
  (!isEmptyListingsDocument(document) ||
    document.proxyPaymentCurrencies !== undefined);
type PeerListingsByPubkey = Readonly<Record<Pubkey, PeerListings>>;
export const peerListingsAtom = keep<PeerListingsByPubkey>({});
const isPk = Schema.is(Pubkey);
export const withNewerPeerListings = (
  cur: PeerListingsByPubkey,
  inc: PeerListingsByPubkey,
  { takeEqual }: { readonly takeEqual: boolean },
): PeerListingsByPubkey => {
  let next: Record<Pubkey, PeerListings> | null = null;
  for (const [pk, entry] of Object.entries(inc)) {
    if (!isPk(pk)) continue;
    const known = cur[pk];
    if (
      known &&
      (known.updatedAt > entry.updatedAt ||
        (!takeEqual && known.updatedAt === entry.updatedAt))
    )
      continue;
    next ??= { ...cur };
    next[pk] = entry;
  }
  return next ?? cur;
};
const DocJson = Schema.fromJsonString(ListingsDocument);
const decDoc = Schema.decodeUnknownOption(DocJson);
const encDoc = Schema.encodeSync(DocJson);
export const peerListingsOfRecords = (
  records: readonly PeerListingsRecord[],
  reader: Pubkey,
): PeerListingsByPubkey => {
  const byAuthor: Record<Pubkey, PeerListings> = {};
  for (const r of records) {
    if (r.reader !== reader) continue;
    const doc = decDoc(r.document);
    if (Option.isSome(doc))
      byAuthor[r.author] = { document: doc.value, updatedAt: r.publishedAtSec };
  }
  return byAuthor;
};
export const peerListingsToStore = (
  peers: PeerListingsByPubkey,
  records: readonly PeerListingsRecord[],
  reader: Pubkey,
): readonly PeerListingsRecord[] => {
  const storedAt = new Map(
    records
      .filter((r) => r.reader === reader)
      .map((r) => [r.author, r.publishedAtSec]),
  );
  return Object.entries(peers).flatMap(([author, { document, updatedAt }]) =>
    isPk(author) && updatedAt > 0 && updatedAt > (storedAt.get(author) ?? 0)
      ? [
          {
            reader,
            author,
            document: encDoc(document),
            publishedAtSec: updatedAt,
          },
        ]
      : [],
  );
};
// Migration bridge; removal gate in linky-core/src/react/migrations/AGENTS.md
const LEGACY_PREFIX = "linky.listings.peers.v1.";
const decLegacy = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Pubkey, PeerListings)),
);
export const loadLegacyPeerListings = (
  kv: KeyValuePort,
  ownPk: Pubkey,
): PeerListingsByPubkey | null => {
  const stored = kv.getItem(LEGACY_PREFIX + ownPk);
  return stored === null
    ? null
    : Option.getOrElse(decLegacy(stored), () => ({}));
};
export const forgetLegacyPeerListings = (
  kv: KeyValuePort,
  ownPk: Pubkey,
): void => kv.removeItem(LEGACY_PREFIX + ownPk);
