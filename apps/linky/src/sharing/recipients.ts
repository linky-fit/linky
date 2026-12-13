import { decodeNpub, type Pubkey } from "@linky-fit/linkstr";
import type { ContactRecord } from "@linky-fit/linksync";
import {
  createContactNameFormatter,
  isDeletedContact,
} from "@linky-fit/linky-core/utils/contactName";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { saltedId } from "../navigation/saltedId";

type Contact = Pick<ContactRecord, "id" | "npub" | "name"> &
  Partial<Pick<ContactRecord, "archivedAtSec" | "nameSetByUser">>;

export const shareRecipients = (
  contacts: readonly Contact[],
  blocked: readonly string[],
  latest: ReadonlyMap<string, { readonly createdAtSec: number }>,
  owner: Pubkey,
  salt: string,
) => {
  const nameOf = createContactNameFormatter(contacts);
  return contacts
    .flatMap((contact) => {
      const npub = normalizeNpubIdentifier(contact.npub ?? "");
      const pubkey = npub && decodeNpub(npub);
      if (
        !npub ||
        !pubkey ||
        pubkey === owner ||
        blocked.includes(pubkey) ||
        isDeletedContact(contact)
      )
        return [];
      return [
        {
          id: saltedId(`share:${owner}:${pubkey}`, salt),
          contactId: contact.id,
          name: nameOf(contact) || formatShortNpub(npub),
          npub,
          pubkey,
          at: latest.get(contact.id)?.createdAtSec ?? 0,
        },
      ];
    })
    .sort((a, b) => b.at - a.at || a.name.localeCompare(b.name));
};

export type Recipient = ReturnType<typeof shareRecipients>[number];

export const suggestionsFor = (
  contacts: readonly Recipient[],
  enabled: boolean,
  now: number,
) =>
  enabled
    ? contacts
        .filter(({ at }) => at > 0 && now - at < 30 * 86400)
        .slice(0, 8)
        .map(({ id, name }) => ({ id, name }))
    : [];
