import { formatShortNpub } from "./formatting";
import { normalizeProfileName } from "@linky-fit/linky-core/utils/profileName";

interface NamedContact {
  /** Set on a deleted contact, which no longer competes for its name. */
  archivedAtSec?: number | string | null | undefined;
  name?: string | null | undefined;
  nameSetByUser?: number | boolean | null | undefined;
  npub?: string | null | undefined;
}

/** Deleted contacts keep their row; `archivedAtSec` (a frozen column name) records the deletion. */
export const isDeletedContact = (contact: NamedContact): boolean =>
  Number(contact.archivedAtSec ?? 0) > 0;

export const hasLocalContactName = (contact: NamedContact): boolean =>
  contact.nameSetByUser === 1 || contact.nameSetByUser === true;

export const getContactName = (contact: NamedContact): string =>
  hasLocalContactName(contact) || !contact.npub
    ? (contact.name ?? "").trim()
    : normalizeProfileName(contact.name ?? "");

const collisionKey = (name: string): string =>
  normalizeProfileName(name)
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
    .toLowerCase();

const identityKey = (npub: string | null | undefined): string =>
  (npub ?? "").trim().toLowerCase();

export const createContactNameFormatter = (
  contacts: readonly NamedContact[],
) => {
  const identitiesByName = new Map<string, Set<string>>();
  for (const contact of contacts) {
    if (isDeletedContact(contact)) continue;
    const key = collisionKey(getContactName(contact));
    if (!key) continue;
    const identities = identitiesByName.get(key) ?? new Set<string>();
    identities.add(identityKey(contact.npub));
    identitiesByName.set(key, identities);
  }
  return (contact: NamedContact): string => {
    const name = getContactName(contact);
    if (!name || hasLocalContactName(contact) || !contact.npub) return name;
    const hasCollision =
      (identitiesByName.get(collisionKey(name))?.size ?? 0) > 1;
    return hasCollision ? `${name} (${formatShortNpub(contact.npub)})` : name;
  };
};
