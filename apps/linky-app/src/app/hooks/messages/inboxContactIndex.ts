import { decodeNpub } from "@linky-fit/linkstr";
import {
  createContactNameFormatter,
  isDeletedContact,
} from "@linky-fit/linky-core/utils/contactName";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { trimString } from "@linky-fit/linky-core/utils/validation";
import type { ContactNameRowLike } from "@linky-fit/linky-core/types/appTypes";
import type { InboxContact } from "./inboxNotifications";

export type InboxContactRowLike = ContactNameRowLike & {
  npub?: string | null | undefined;
  nameSetByUser?: boolean | number | null | undefined;
};

// Row order follows the physical createdAt, which a shard move resets, so
// duplicates of one npub are ranked by deletion state and id instead.
const byRoutingPreference = (
  a: InboxContactRowLike,
  b: InboxContactRowLike,
): number => {
  const deletedDiff = Number(isDeletedContact(a)) - Number(isDeletedContact(b));
  if (deletedDiff !== 0) return deletedDiff;
  const aId = trimString(a.id);
  const bId = trimString(b.id);
  return aId < bId ? -1 : aId > bId ? 1 : 0;
};

/**
 * Maps a sender pubkey to the contact its messages land on. Deleted contacts
 * stay in the index: when no live contact shares their npub, their incoming
 * messages land on them, which then restores them.
 */
export const buildContactIndex = (
  contacts: readonly InboxContactRowLike[],
): Map<string, InboxContact> => {
  const contactByPubkey = new Map<string, InboxContact>();
  const formatName = createContactNameFormatter(contacts);
  for (const contact of [...contacts].sort(byRoutingPreference)) {
    const npub = normalizeNpubIdentifier(contact.npub ?? "");
    if (!npub) continue;
    const pubkey = decodeNpub(npub);
    const id = trimString(contact.id);
    if (!pubkey || !id || contactByPubkey.has(pubkey)) continue;
    contactByPubkey.set(pubkey, {
      id,
      name: formatName(contact) || null,
      npub,
    });
  }
  return contactByPubkey;
};
