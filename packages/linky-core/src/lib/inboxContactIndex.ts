import { decodeNpub } from "@linky-fit/linkstr";
import type { ContactNameRowLike } from "../types/appTypes";
import {
  createContactNameFormatter,
  isDeletedContact,
} from "../utils/contactName";
import { normalizeNpubIdentifier } from "../utils/nostrNpub";
import { trimString } from "../utils/validation";
import type { InboxContact } from "./inboxNotifications";
export type InboxContactRowLike = ContactNameRowLike & {
  npub?: string | null | undefined;
  nameSetByUser?: boolean | number | null | undefined;
};
export const buildContactIndex = (
  contacts: readonly InboxContactRowLike[],
): Map<string, InboxContact> => {
  const byPk = new Map<string, InboxContact>();
  const fmt = createContactNameFormatter(contacts);
  const sorted = [...contacts].sort(
    (a, b) =>
      Number(isDeletedContact(a)) - Number(isDeletedContact(b)) ||
      trimString(a.id).localeCompare(trimString(b.id)),
  );
  for (const c of sorted) {
    const npub = normalizeNpubIdentifier(c.npub ?? "");
    const pk = npub ? decodeNpub(npub) : null;
    const id = trimString(c.id);
    if (npub && pk && id && !byPk.has(pk))
      byPk.set(pk, { id, name: fmt(c) || null, npub });
  }
  return byPk;
};
