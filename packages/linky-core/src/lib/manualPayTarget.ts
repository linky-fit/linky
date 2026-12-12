import type { ContactId } from "@linky-fit/linksync";
interface ManualPayContact {
  id: ContactId;
  lnAddress?: string | null;
  name?: string | null;
  npub?: string | null;
}
const SCAN_PREFIX =
  /^(lnbc|lntb|lnbcrt|lnurl|cashu|creq|npub|nprofile|nevent|note|nostr)/i;
export const normalizeSearch = (v: string | null | undefined): string =>
  (v ?? "").trim().toLocaleLowerCase();
export const shouldTryLinkyAlias = (raw: string): boolean => {
  const v = raw.trim();
  return (
    Boolean(v) &&
    !/[@:/]/.test(v) &&
    !SCAN_PREFIX.test(v) &&
    /^[a-z0-9._-]+$/i.test(v)
  );
};
export const contactSearchFields = (c: ManualPayContact): string[] => {
  const ln = (c.lnAddress ?? "").trim();
  const at = ln.indexOf("@");
  return [
    (c.name ?? "").trim(),
    ln,
    at > 0 ? ln.slice(0, at) : "",
    (c.npub ?? "").trim(),
  ].filter(Boolean);
};
export const findExactContact = (
  contacts: readonly ManualPayContact[],
  query: string,
): ManualPayContact | null => {
  const needle = normalizeSearch(query);
  return needle
    ? (contacts.find(
        (c) =>
          normalizeSearch(c.name) === needle ||
          normalizeSearch(c.npub) === needle,
      ) ?? null)
    : null;
};
