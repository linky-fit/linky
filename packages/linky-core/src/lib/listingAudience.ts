import * as LSTR from "@linky-fit/linkstr";
import * as LS from "@linky-fit/linksync";
import { Option, Schema } from "effect";
import type { Translate } from "../i18n/index";
import { getContactGroups } from "../utils/contactGroups";
import { isDeletedContact } from "../utils/contactName";
import { normalizeNpubIdentifier } from "../utils/nostrNpub";
import { listingOfRecord } from "./listings";
export type ListingAudience =
  | { readonly kind: "contacts" }
  | { readonly kind: "network" }
  | { readonly kind: "group"; readonly group: string };
export const LISTING_AUDIENCE_KINDS = ["network", "contacts", "group"] as const;
const StoredAud = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({ kind: Schema.Literal("network") }),
    Schema.Struct({
      kind: Schema.Literal("group"),
      group: Schema.Trimmed.check(Schema.isNonEmpty()),
    }),
  ]),
);
const decAud = Schema.decodeUnknownOption(StoredAud);
const encAud = Schema.encodeSync(StoredAud);
export const listingAudienceOfRecord = (
  r: Pick<LS.ListingRecord, "audience">,
): ListingAudience | null =>
  r.audience === null
    ? { kind: "contacts" }
    : Option.getOrNull(decAud(r.audience));
export const listingAudienceColumn = (a: ListingAudience): string | null =>
  a.kind === "contacts" ? null : encAud(a);
export const contactGroupLabel = (
  g: string,
  counts: ReadonlyMap<string, number>,
): string => `${g} (${counts.get(g) ?? 0})`;
export const listingAudienceLabel = (
  a: ListingAudience | null,
  t: Translate,
  counts: ReadonlyMap<string, number>,
): string =>
  a === null
    ? t("listingAudienceNobody")
    : a.kind === "group"
      ? contactGroupLabel(a.group, counts)
      : t(
          a.kind === "network"
            ? "listingAudienceNetwork"
            : "listingAudienceContacts",
        );
export interface ListingsRecipient {
  readonly pubkey: LSTR.Pubkey;
  readonly groups: ReadonlyArray<string>;
}
export const listingsRecipients = (
  rows: ReadonlyArray<
    Pick<
      LS.ContactRecord,
      "npub" | "groupName" | "groupNamesJson" | "archivedAtSec"
    >
  >,
  blocked: ReadonlyArray<string>,
  own: LSTR.Pubkey | null,
): ReadonlyArray<ListingsRecipient> => {
  const excl = new Set<string>(blocked);
  if (own) excl.add(own);
  const byPk = new Map<LSTR.Pubkey, Set<string>>();
  for (const r of rows) {
    if (isDeletedContact(r)) continue;
    const npub = normalizeNpubIdentifier(r.npub ?? "");
    const pk = npub ? LSTR.parsePubkey(npub) : null;
    if (!pk || excl.has(pk)) continue;
    const gs = byPk.get(pk) ?? new Set<string>();
    for (const g of getContactGroups(r)) gs.add(g);
    byPk.set(pk, gs);
  }
  return [...byPk.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([pubkey, gs]) => ({ pubkey, groups: [...gs].sort() }));
};
export const buildListingsDraft = (p: {
  readonly records: ReadonlyArray<LS.ListingRecord>;
  readonly cash: LSTR.CashIntent | null;
  readonly proxyPaymentCurrencies: ReadonlyArray<LSTR.ProxyPaymentCurrency> | null;
  readonly recipients: ReadonlyArray<ListingsRecipient>;
  readonly peerDocuments: Readonly<
    Record<LSTR.Pubkey, { document: LSTR.ListingsDocument; updatedAt: number }>
  >;
  readonly passOn: boolean;
  readonly hidden: ReadonlySet<string>;
}): LSTR.ListingsDraft => {
  const everyone: LSTR.Listing[] = [];
  const byGroup = new Map<string, LSTR.Listing[]>();
  for (const r of [...p.records].sort(
    (a, b) => a.createdAtSec - b.createdAtSec,
  )) {
    if (r.pausedAtSec !== null) continue;
    const l = listingOfRecord(r);
    const a = listingAudienceOfRecord(r);
    if (!l || !a) continue;
    if (a.kind === "group")
      byGroup.set(a.group, [...(byGroup.get(a.group) ?? []), l]);
    else
      everyone.push(
        a.kind === "network" ? new LSTR.Listing({ ...l, reach: "network" }) : l,
      );
  }
  const queues = p.passOn
    ? p.recipients
        .flatMap(({ pubkey }) =>
          p.peerDocuments[pubkey]
            ? [{ pubkey, ...p.peerDocuments[pubkey] }]
            : [],
        )
        .sort(
          (a, b) =>
            b.updatedAt - a.updatedAt || a.pubkey.localeCompare(b.pubkey),
        )
        .map(({ pubkey, document }) =>
          document.listings
            .filter(
              (l) =>
                l.reach === "network" &&
                !p.hidden.has(LS.listingKey(pubkey, l.id)),
            )
            .reverse()
            .map(
              (listing) => new LSTR.SharedListing({ author: pubkey, listing }),
            ),
        )
    : [];
  const passedOn = Array.from(
    { length: Math.max(0, ...queues.map((q) => q.length)) },
    (_, i) => queues.flatMap((q) => q[i] ?? []),
  ).flat();
  const audiences = [...byGroup.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([g, listings]) => {
      const mem = p.recipients
        .filter((r) => r.groups.includes(g))
        .map((r) => r.pubkey);
      return mem.length
        ? [new LSTR.ListingsAudience({ listings, recipients: mem })]
        : [];
    });
  return new LSTR.ListingsDraft({
    document: new LSTR.ListingsDocument({
      cash: p.cash,
      listings: everyone,
      ...(passedOn.length ? { passedOn } : {}),
      ...(p.proxyPaymentCurrencies === null
        ? {}
        : { proxyPaymentCurrencies: p.proxyPaymentCurrencies }),
    }),
    recipients: p.recipients.map((r) => r.pubkey),
    audiences,
  });
};
export interface ListingSource {
  readonly pubkey: LSTR.Pubkey;
  readonly name: string;
  readonly pictureUrl: string | null;
  readonly updatedAt: number;
  readonly document: LSTR.ListingsDocument;
  readonly reachesReader: boolean;
}
interface PeerEntry {
  readonly author: LSTR.Pubkey;
  readonly listing: LSTR.Listing;
  readonly via: ReadonlyArray<ListingSource>;
}
export const peerListingEntries = (
  sources: ReadonlyArray<ListingSource>,
  own: LSTR.Pubkey | null,
  blocked: ReadonlySet<string>,
): ReadonlyArray<PeerEntry> => {
  const direct: PeerEntry[] = [];
  const authors = new Set<LSTR.Pubkey>();
  for (const s of sources) {
    if (s.reachesReader) authors.add(s.pubkey);
    for (const listing of s.document.listings)
      direct.push({ author: s.pubkey, listing, via: [] });
  }
  const passed = new Map<
    string,
    { listing: LSTR.Listing; author: LSTR.Pubkey; via: ListingSource[] }
  >();
  for (const s of [...sources].sort((a, b) => b.updatedAt - a.updatedAt)) {
    for (const { author, listing } of s.document.passedOn ?? []) {
      if (author === own || blocked.has(author) || authors.has(author))
        continue;
      const k = `${author}:${listing.id}`;
      const e = passed.get(k);
      if (e) {
        if (!e.via.includes(s)) e.via.push(s);
      } else passed.set(k, { author, listing, via: [s] });
    }
  }
  return [...direct, ...passed.values()];
};
export const partitionPeerListings = <E extends PeerEntry>(
  entries: ReadonlyArray<E>,
  hidden: ReadonlySet<string>,
  pinned: ReadonlySet<string>,
) => {
  const out: { pinned: E[]; offered: E[]; wanted: E[]; hidden: E[] } = {
    pinned: [],
    offered: [],
    wanted: [],
    hidden: [],
  };
  for (const e of entries) {
    const k = LS.listingKey(e.author, e.listing.id);
    const dst = hidden.has(k)
      ? out.hidden
      : pinned.has(k)
        ? out.pinned
        : e.listing.side === "offer"
          ? out.offered
          : out.wanted;
    dst.push(e);
  }
  return out;
};
