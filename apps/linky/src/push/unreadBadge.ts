import type { ContactRowLike } from "@linky-fit/linky-core/types/appTypes";
import { Pubkey } from "@linky-fit/linkstr";
import { decodeNpubOnce } from "@linky-fit/linky-core/lib/contactIdentity";
import { isDeletedContact } from "@linky-fit/linky-core/utils/contactName";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { Schema } from "effect";

export const UnreadBadge = Schema.Struct({
  recipientPubkey: Pubkey,
  peers: Schema.Array(Pubkey),
  groups: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  payments: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
});
export type UnreadBadge = typeof UnreadBadge.Type;

export const badgeCount = (badge: UnreadBadge | null) =>
  badge ? badge.peers.length + badge.groups + (badge.payments ?? 0) : 0;

const contactPubkey = (contact: ContactRowLike) =>
  decodeNpubOnce(normalizeNpubIdentifier(contact.npub ?? "") ?? "");

/** The contacts with an unread conversation, without deleted and blocked ones. A contact may have lost its key. */
export const unreadContacts = (
  contacts: readonly ContactRowLike[],
  unread: ReadonlyMap<string, number>,
  blocked: readonly Pubkey[],
) =>
  contacts.filter((contact) => {
    if (!unread.has(contact.id ?? "") || isDeletedContact(contact))
      return false;
    const pubkey = contactPubkey(contact);
    return pubkey === null || !blocked.includes(pubkey);
  });

/** The distinct keys of `contacts`, sorted. */
export const contactPeers = (contacts: readonly ContactRowLike[]): Pubkey[] =>
  [
    ...new Set(contacts.flatMap((contact) => contactPubkey(contact) ?? [])),
  ].sort();
