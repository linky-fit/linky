export const stripLightningPrefix = (value: string): string =>
  value
    .trim()
    .replace(/^lightning:/i, "")
    .trim();
export interface LightningAddressParts {
  readonly domain: string;
  readonly user: string;
}
export const splitLightningAddress = (
  value: string,
): LightningAddressParts | null => {
  const t = value.trim();
  const i = t.lastIndexOf("@");
  return i <= 0 || i === t.length - 1
    ? null
    : { user: t.slice(0, i), domain: t.slice(i + 1) };
};
const PATTERN = /^[^@\s/:]+@[^@\s/:?#\\%]+\.[^@\s/:?#\\%]+$/;
export const isLightningAddress = (value: string): boolean =>
  PATTERN.test(stripLightningPrefix(value));
export const getLightningAddressRequestUrl = (
  lightningAddress: string,
): string => {
  // LUD-16 usernames are lowercase-only; servers reject mixed-case addresses.
  const parts = splitLightningAddress(stripLightningPrefix(lightningAddress));
  if (!parts) throw new Error("Invalid lightning address");
  return `https://${parts.domain.toLowerCase()}/.well-known/lnurlp/${encodeURIComponent(parts.user.toLowerCase())}`;
};
