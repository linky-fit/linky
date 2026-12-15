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

export function unreadPeers(
  contacts: readonly ContactRowLike[],
  unread: ReadonlyMap<string, number>,
  blocked: readonly Pubkey[],
): Pubkey[] {
  const peers = new Set<Pubkey>();
  for (const contact of contacts) {
    if (!unread.has(contact.id ?? "") || isDeletedContact(contact)) continue;
    const pubkey = decodeNpubOnce(
      normalizeNpubIdentifier(contact.npub ?? "") ?? "",
    );
    if (pubkey && !blocked.includes(pubkey)) peers.add(pubkey);
  }
  return [...peers].sort();
}
