import {
  Listing,
  ListingsAudience,
  parsePubkey,
  ListingsDocument,
  ListingsDraft,
  SharedListing,
  type ContactReport,
  type CashIntent,
  type ProxyPaymentCurrency,
  type Pubkey,
} from "@linky-fit/linkstr";
import {
  listingKey,
  type ContactRecord,
  type ListingRecord,
} from "@linky-fit/linksync";
import { Option, Schema } from "effect";
import type { Translate } from "../i18n/index";
import { isDeletedContact } from "../utils/contactName";
import { getContactGroups } from "../utils/contactGroups";
import { normalizeNpubIdentifier } from "../utils/nostrNpub";
import { listingOfRecord } from "./listings";

/** Who sees a listing: the contacts, their contacts too, or one contact group only. */
export type ListingAudience =
  | { readonly kind: "contacts" }
  | { readonly kind: "network" }
  | { readonly kind: "group"; readonly group: string };

export const LISTING_AUDIENCE_KINDS = [
  "network",
  "contacts",
  "group",
] as const satisfies ReadonlyArray<ListingAudience["kind"]>;

const StoredAudience = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({ kind: Schema.Literal("network") }),
    Schema.Struct({
      kind: Schema.Literal("group"),
      group: Schema.Trimmed.check(Schema.isNonEmpty()),
    }),
  ]),
);
const decodeStoredAudience = Schema.decodeUnknownOption(StoredAudience);
const encodeStoredAudience = Schema.encodeSync(StoredAudience);

/** The audience of a stored row; null when the column holds something unknown, which publishes the listing to nobody. */
export const listingAudienceOfRecord = (
  record: Pick<ListingRecord, "audience">,
): ListingAudience | null =>
  record.audience === null
    ? { kind: "contacts" }
    : Option.getOrNull(decodeStoredAudience(record.audience));

/** The `audience` column for `audience`: null for the contacts, the default. */
export const listingAudienceColumn = (
  audience: ListingAudience,
): string | null =>
  audience.kind === "contacts" ? null : encodeStoredAudience(audience);

/** A group with how many contacts are in it: `Rodina (3)`. */
export const contactGroupLabel = (
  group: string,
  groupCounts: ReadonlyMap<string, number>,
): string => `${group} (${groupCounts.get(group) ?? 0})`;

/** Who sees an own listing, as its row and detail name it. */
export const listingAudienceLabel = (
  audience: ListingAudience | null,
  t: Translate,
  groupCounts: ReadonlyMap<string, number>,
): string =>
  audience === null
    ? t("listingAudienceNobody")
    : audience.kind === "group"
      ? contactGroupLabel(audience.group, groupCounts)
      : t(
          audience.kind === "network"
            ? "listingAudienceNetwork"
            : "listingAudienceContacts",
        );

/** A saved contact who gets a key slot, with the groups they are in. */
export interface ListingsRecipient {
  readonly pubkey: Pubkey;
  readonly groups: ReadonlyArray<string>;
}

/**
 * The contacts who get a key slot: saved, not blocked, not the user, with a
 * pubkey; with their groups, which decide the group listings they read.
 */
export const listingsRecipients = (
  rows: ReadonlyArray<
    Pick<
      ContactRecord,
      "npub" | "groupName" | "groupNamesJson" | "archivedAtSec"
    >
  >,
  blocked: ReadonlyArray<string>,
  ownPubkey: Pubkey | null,
): ReadonlyArray<ListingsRecipient> => {
  const excluded = new Set<string>(blocked);
  if (ownPubkey) excluded.add(ownPubkey);
  const recipients = new Map<Pubkey, Set<string>>();
  for (const row of rows) {
    if (isDeletedContact(row)) continue;
    const npub = normalizeNpubIdentifier(row.npub ?? "");
    const pubkey = npub ? parsePubkey(npub) : null;
    if (!pubkey || excluded.has(pubkey)) continue;
    const groups = recipients.get(pubkey) ?? new Set<string>();
    for (const group of getContactGroups(row)) groups.add(group);
    recipients.set(pubkey, groups);
  }
  return [...recipients.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([pubkey, groups]) => ({ pubkey, groups: [...groups].sort() }));
};

interface ListingsDraftInput {
  readonly reports?: readonly ContactReport[];
  readonly records: ReadonlyArray<ListingRecord>;
  readonly cash: CashIntent | null;
  readonly trustedMints?: readonly string[];
  /** The currencies the user pays bank transfers in for their contacts, or null until configured. */
  readonly proxyPaymentCurrencies: ReadonlyArray<ProxyPaymentCurrency> | null;
  readonly recipients: ReadonlyArray<ListingsRecipient>;
  /** The documents the recipients share with the user, whose `network` listings the user passes on. */
  readonly peerDocuments: Readonly<
    Record<Pubkey, { document: ListingsDocument; updatedAt: number }>
  >;
  /** Whether the user passes the contacts' network listings on at all. */
  readonly passOn: boolean;
  /** The listings the user hid, as `listingKey`s; never passed on. */
  readonly hidden: ReadonlySet<string>;
}

const byKey =
  <A>(key: (value: A) => string) =>
  (left: A, right: A) =>
    key(left).localeCompare(key(right));

/**
 * The recipients' own network listings the user did not hide, taken in turns
 * from each contact, newest document first and each contact's newest listing
 * first, so a publish that keeps only the first ones keeps some of everyone's.
 */
const passedOnListings = (
  recipients: ReadonlyArray<ListingsRecipient>,
  peerDocuments: ListingsDraftInput["peerDocuments"],
  hidden: ReadonlySet<string>,
): Array<SharedListing> => {
  const queues = recipients
    .flatMap(({ pubkey }) => {
      const peer = peerDocuments[pubkey];
      return peer ? [{ pubkey, ...peer }] : [];
    })
    .sort(
      (left, right) =>
        right.updatedAt - left.updatedAt ||
        left.pubkey.localeCompare(right.pubkey),
    )
    .map(({ pubkey, document }) =>
      document.listings
        .filter(
          (listing) =>
            listing.reach === "network" &&
            !hidden.has(listingKey(pubkey, listing.id)),
        )
        .reverse()
        .map((listing) => new SharedListing({ author: pubkey, listing })),
    );
  const longest = Math.max(0, ...queues.map((queue) => queue.length));
  return Array.from({ length: longest }, (_, turn) =>
    queues.flatMap((queue) => queue[turn] ?? []),
  ).flat();
};

/**
 * What to publish: the contacts' and the network's listings for every
 * recipient, the contacts' network listings passed on to them unless the user
 * opted out, and one audience per group with listings for its members only.
 * A group nobody is in publishes its listings to nobody, and a paused listing
 * goes to nobody until it is resumed.
 */
export const buildListingsDraft = ({
  records,
  cash,
  reports,
  proxyPaymentCurrencies,
  trustedMints,
  recipients,
  peerDocuments,
  passOn,
  hidden,
}: ListingsDraftInput): ListingsDraft => {
  const everyone: Array<Listing> = [];
  const byGroup = new Map<string, Array<Listing>>();
  for (const record of [...records].sort(
    (left, right) => left.createdAtSec - right.createdAtSec,
  )) {
    if (record.pausedAtSec !== null) continue;
    const listing = listingOfRecord(record);
    const audience = listingAudienceOfRecord(record);
    if (listing === null || audience === null) continue;
    if (audience.kind === "group") {
      byGroup.set(audience.group, [
        ...(byGroup.get(audience.group) ?? []),
        listing,
      ]);
    } else if (audience.kind === "network") {
      everyone.push(new Listing({ ...listing, reach: "network" }));
    } else {
      everyone.push(listing);
    }
  }
  const passedOn = passOn
    ? passedOnListings(recipients, peerDocuments, hidden)
    : [];
  // An otherwise empty document still gives a payer proof that we saved them back.
  const currencies =
    proxyPaymentCurrencies ??
    (recipients.some(
      ({ pubkey }) =>
        peerDocuments[pubkey]?.document.proxyPaymentCurrencies?.length,
    )
      ? []
      : null);
  return new ListingsDraft({
    document: new ListingsDocument({
      cash,
      ...(reports?.length ? { reports } : {}),
      ...(trustedMints?.length ? { trustedMints } : {}),
      listings: everyone,
      ...(passedOn.length > 0 ? { passedOn } : {}),
      ...(currencies === null ? {} : { proxyPaymentCurrencies: currencies }),
    }),
    recipients: recipients.map(({ pubkey }) => pubkey),
    audiences: [...byGroup.entries()]
      .sort(byKey(([group]) => group))
      .flatMap(([group, listings]) => {
        const members = recipients
          .filter(({ groups }) => groups.includes(group))
          .map(({ pubkey }) => pubkey);
        return members.length === 0
          ? []
          : [new ListingsAudience({ listings, recipients: members })];
      }),
  });
};

/** Whether an active listing is for a group none of the recipients is in, which `buildListingsDraft` leaves out. */
export const hasGroupWithoutMembers = (
  records: ReadonlyArray<ListingRecord>,
  recipients: ReadonlyArray<ListingsRecipient>,
): boolean =>
  records.some((record) => {
    const audience = listingAudienceOfRecord(record);
    return (
      record.pausedAtSec === null &&
      audience?.kind === "group" &&
      !recipients.some(({ groups }) => groups.includes(audience.group))
    );
  });

/** A contact the listings reached the user through. */
export interface ListingSource {
  readonly pubkey: Pubkey;
  readonly name: string;
  readonly pictureUrl: string | null;
  readonly updatedAt: number;
  readonly document: ListingsDocument;
  /** Whether the contact shares with the user, so their document has all the user may see of theirs. */
  readonly reachesReader: boolean;
}

/** One listing someone else shares, as the user sees it. */
export interface PeerListingEntry {
  readonly author: Pubkey;
  readonly listing: Listing;
  /** The contacts who passed it on, newest document first; empty when the author shares it directly. */
  readonly via: ReadonlyArray<ListingSource>;
}

/**
 * The listings the sources share directly, then those they pass on that the
 * user does not get from the author: one entry per author and listing, in the
 * version of the newest document, with every contact who passed it on. An
 * author who shares with the user directly counts by their own document only,
 * since a copy of what they withdrew lives on until whoever passed it on
 * publishes again. The user's own listings and blocked authors are left out.
 */
export const peerListingEntries = (
  sources: ReadonlyArray<ListingSource>,
  ownPubkey: Pubkey | null,
  blocked: ReadonlySet<string>,
): ReadonlyArray<PeerListingEntry> => {
  const direct: Array<PeerListingEntry> = [];
  const directAuthors = new Set<Pubkey>();
  for (const source of sources) {
    if (source.reachesReader) directAuthors.add(source.pubkey);
    for (const listing of source.document.listings) {
      direct.push({ author: source.pubkey, listing, via: [] });
    }
  }
  const passed = new Map<
    string,
    { listing: Listing; author: Pubkey; via: Array<ListingSource> }
  >();
  const newestFirst = [...sources].sort(
    (left, right) => right.updatedAt - left.updatedAt,
  );
  for (const source of newestFirst) {
    for (const { author, listing } of source.document.passedOn ?? []) {
      const key = `${author}:${listing.id}`;
      if (
        author === ownPubkey ||
        blocked.has(author) ||
        directAuthors.has(author)
      ) {
        continue;
      }
      const entry = passed.get(key);
      if (entry) {
        if (!entry.via.includes(source)) entry.via.push(source);
      } else {
        passed.set(key, { author, listing, via: [source] });
      }
    }
  }
  return [...direct, ...passed.values()];
};

/** Splits others' listings by where the list shows them; a listing both hidden and pinned, from two devices at once, stays hidden. */
export const partitionPeerListings = <Entry extends PeerListingEntry>(
  entries: ReadonlyArray<Entry>,
  hidden: ReadonlySet<string>,
  pinned: ReadonlySet<string>,
): {
  pinned: ReadonlyArray<Entry>;
  offered: ReadonlyArray<Entry>;
  wanted: ReadonlyArray<Entry>;
  hidden: ReadonlyArray<Entry>;
} => {
  const placeOf = ({ author, listing }: Entry) => {
    const key = listingKey(author, listing.id);
    return hidden.has(key)
      ? "hidden"
      : pinned.has(key)
        ? "pinned"
        : listing.side === "offer"
          ? "offered"
          : "wanted";
  };
  const of = (place: ReturnType<typeof placeOf>) =>
    entries.filter((entry) => placeOf(entry) === place);
  return {
    pinned: of("pinned"),
    offered: of("offered"),
    wanted: of("wanted"),
    hidden: of("hidden"),
  };
};
