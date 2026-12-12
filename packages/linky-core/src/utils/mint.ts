import {
  isTestMintUrl as sharedIsTestMintUrl,
  parseMintUrl,
  type MintUrl,
} from "@linky-fit/linkshu";
export {
  GENERIC_MINT_ICON_DATA_URL,
  getMintIconOverride,
} from "@linky-fit/linkshu";

export interface MintIcon {
  failed: boolean;
  host: string | null;
  origin: string | null;
  url: string | null;
}

export type MintBadgeKind = "default" | "recommended" | "test";

export const FALLBACK_PRODUCTION_MINT_URL = "https://cashu.cz";
export const PRODUCTION_MINTS = [
  FALLBACK_PRODUCTION_MINT_URL,
  "https://mint.minibits.cash/Bitcoin",
  "https://kashu.me",
];
export const CASHU_DEFAULT_MINT_OVERRIDE_STORAGE_KEY =
  "linky.cashu.defaultMintOverride.v1";
export const CASHU_SEEN_MINTS_STORAGE_KEY = "linky.cashu.seenMints.v1";

type MintStringInput =
  | bigint
  | boolean
  | number
  | { toString(): string }
  | string
  | symbol
  | null
  | undefined;

export const normalizeMintUrl = (value: MintStringInput): string => {
  const stripped = String(value ?? "")
    .trim()
    .replace(/\/+$/, "");
  if (!stripped) return "";
  try {
    const u = new URL(stripped);
    if (u.host.toLowerCase() === "mint.minibits.cash") {
      return "https://mint.minibits.cash/Bitcoin";
    }
    return `${u.origin}${u.pathname.replace(/\/+$/, "")}`.replace(/\/+$/, "");
  } catch {
    return stripped;
  }
};

export const toMintUrl = (value: MintStringInput): MintUrl | null =>
  parseMintUrl(normalizeMintUrl(value));

export const getMintOriginAndHost = (
  mint: MintStringInput,
): { origin: string | null; host: string | null } => {
  const raw = String(mint ?? "").trim();
  if (!raw) return { origin: null, host: null };
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return { origin: u.origin, host: u.host };
  } catch {
    return { origin: null, host: raw };
  }
};

export const isTestMintUrl = (mint: MintStringInput): boolean =>
  sharedIsTestMintUrl(normalizeMintUrl(mint));

export const isHiddenTestMint = (
  mint: string | null | undefined,
  allowTestMints: boolean,
): boolean => !allowTestMints && isTestMintUrl(mint);

export const formatMintLabel = (mintUrl: string): string =>
  mintUrl.replace(/^https?:\/\//i, "");

export const fallbackLetterOf = (mint: string): string =>
  (formatMintLabel(mint).match(/[a-z]/i)?.[0] ?? "?").toUpperCase();

export const mintKindBadge = (mintUrl: string): MintBadgeKind | null =>
  isTestMintUrl(mintUrl)
    ? "test"
    : normalizeMintUrl(mintUrl) === FALLBACK_PRODUCTION_MINT_URL
      ? "recommended"
      : null;

export const formatMintHost = (mintUrl: string): string => {
  const withoutScheme = formatMintLabel(mintUrl);
  try {
    return new URL(mintUrl).host || withoutScheme;
  } catch {
    return withoutScheme;
  }
};

export const effectiveDefaultMintUrl = (
  storedMintUrl: string | null,
  allowTestMints: boolean,
  mainMintUrl: string,
): string | null =>
  isHiddenTestMint(storedMintUrl ?? mainMintUrl, allowTestMints)
    ? FALLBACK_PRODUCTION_MINT_URL
    : storedMintUrl;
