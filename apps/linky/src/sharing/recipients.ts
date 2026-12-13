import { decodeNpub, type Pubkey } from "@linky-fit/linkstr";
import type { ContactRecord } from "@linky-fit/linksync";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import type { GroupConversation } from "@linky-fit/linky-core/lib/groupConversations";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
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

const recent = (at: number, now: number) => at > 0 && now - at < 30 * 86400;
const maxSuggestions = 8;

export const suggestionsFor = (
  contacts: readonly Recipient[],
  enabled: boolean,
  now: number,
) =>
  enabled
    ? contacts
        .filter(({ at }) => recent(at, now))
        .slice(0, maxSuggestions)
        .map(({ id, name }) => ({ id, name }))
    : [];

export const iosGroups = (
  groups: readonly GroupConversation[],
  owner: Pubkey,
  blocked: readonly Pubkey[],
  nameOf: (key: Pubkey) => string,
  salt: string,
) =>
  groups.flatMap(({ id, subject, recipients, messages }) => {
    const latest = messages[0];
    if (!latest || recipients.some((key) => blocked.includes(key))) return [];
    const participants = recipients.map(nameOf).join(", ");
    const recipient = {
      id: saltedId(`share-group:${owner}:${id}`, salt),
      name: subject ?? participants,
      participants,
      members: recipients,
    };
    return [
      {
        recipient,
        interaction: latest.deleted
          ? null
          : {
              id: recipient.id,
              at: latest.sentAt,
              incoming: latest.from !== owner,
            },
      },
    ];
  });

export const recentInteractions = (
  recipients: readonly Recipient[],
  latest: ReadonlyMap<
    string,
    Pick<
      LocalNostrMessage,
      "createdAtSec" | "direction" | "deletedAtSec" | "localOnly" | "status"
    >
  >,
  now: number,
  groups: ReturnType<typeof iosGroups> = [],
) =>
  recipients
    .flatMap(({ id, contactId }) => {
      const message = latest.get(contactId);
      if (
        !message ||
        message.localOnly ||
        message.deletedAtSec ||
        message.status === "pending"
      )
        return [];
      return [
        { id, at: message.createdAtSec, incoming: message.direction === "in" },
      ];
    })
    .concat(
      groups.flatMap(({ interaction }) => (interaction ? [interaction] : [])),
    )
    .filter(({ at }) => at <= now && recent(at, now))
    .sort((a, b) => b.at - a.at)
    .slice(0, maxSuggestions);

export const iosRecipients = (
  recipients: readonly Recipient[],
  pictures: Readonly<Record<string, string | null>>,
) =>
  recipients.map(({ id, name, npub, pubkey }) => ({
    id,
    name,
    pubkey,
    // ImageIO needs the PNG rendition of Linky's generated SVG avatars.
    picture: contactPictureUrl(npub, pictures)?.replace(
      /^(https:\/\/api\.dicebear\.com\/[^/?]+\/[^/?]+\/)svg(?=\?|$)/u,
      "$1png",
    ),
  }));
