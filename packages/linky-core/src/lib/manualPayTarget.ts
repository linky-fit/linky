import type { ContactId } from "@linky-fit/linksync";

/** A saved contact as the manual pay field matches it. */
export interface ManualPayContact {
  id: ContactId;
  lnAddress?: string | null;
  name?: string | null;
  npub?: string | null;
}

const scanLikePrefix =
  /^(lnbc|lntb|lnbcrt|lnurl|cashu|creq|npub|nprofile|nevent|note|nostr)/i;
const linkyAliasPattern = /^[a-z0-9._-]+$/i;

export const normalizeSearch = (value: string | null | undefined): string =>
  (value ?? "").trim().toLocaleLowerCase();

const getLightningLocalPart = (
  value: string | null | undefined,
): string | null => {
  const normalized = (value ?? "").trim();
  const at = normalized.indexOf("@");
  if (at <= 0) return null;
  return normalized.slice(0, at);
};

export const shouldTryLinkyAlias = (raw: string): boolean => {
  const value = raw.trim();
  if (!value) return false;
  if (value.includes("@") || value.includes(":") || value.includes("/")) {
    return false;
  }
  if (scanLikePrefix.test(value)) return false;
  return linkyAliasPattern.test(value);
};

export const contactSearchFields = (contact: ManualPayContact): string[] => {
  const lnAddress = (contact.lnAddress ?? "").trim();
  const lnLocal = getLightningLocalPart(lnAddress);
  return [
    (contact.name ?? "").trim(),
    lnAddress,
    (lnLocal ?? "").trim(),
    (contact.npub ?? "").trim(),
  ].filter((field) => field.length > 0);
};

// A typed name or npub picks the contact; a lightning address is paid as itself.
export const findExactContact = (
  contacts: readonly ManualPayContact[],
  query: string,
): ManualPayContact | null => {
  const needle = normalizeSearch(query);
  if (!needle) return null;

  return (
    contacts.find((contact) =>
      [contact.name, contact.npub].some(
        (field) => normalizeSearch(field) === needle,
      ),
    ) ?? null
  );
};
