import { parseTokenText } from "@linky-fit/linkshu";
import { normalizeNpubIdentifier } from "./nostrNpub";
import { parseProfileShareUrl } from "./profileShareUrl";
import { safeDecodeURIComponent } from "./url";

interface NativeDeepLinkScanText {
  kind: "scan-text";
  rawUrl: string;
  text: string;
}

const NOSTR_SCHEME = /^nostr:(\/\/)?/i;
const CASHU_SCHEME = /^cashu:(\/\/)?/i;
const NOSTR_CONNECT_SCHEME = /^nostrconnect:/i;

const decodeTrim = (value: string): string =>
  safeDecodeURIComponent(value).trim();

const normalizeStrictNpub = (value: string): string | null => {
  const normalized = normalizeNpubIdentifier(value);
  return normalized && /^npub1/i.test(normalized)
    ? normalized.toLowerCase()
    : null;
};

const normalizeStrictCashuToken = (value: string): string | null => {
  const trimmed = decodeTrim(value);
  if (!trimmed) return null;
  const normalized = trimmed.replace(/^cashu/i, "cashu");
  return parseTokenText(normalized) ? normalized : null;
};

export const buildCashuDeepLink = (rawToken: string): string | null => {
  const token = normalizeStrictCashuToken(rawToken);
  return token ? `cashu://${token}` : null;
};

// Hash, never query string: keeps tokens out of server logs and Referer headers.
export const buildCashuShareUrl = (rawToken: string): string | null => {
  const token = normalizeStrictCashuToken(rawToken);
  return token ? `https://linky.fit/cashu/#${encodeURIComponent(token)}` : null;
};

const extractNpubFromCandidate = (value: string): string | null => {
  const trimmed = decodeTrim(value);
  if (!trimmed) return null;
  const direct = normalizeStrictNpub(trimmed);
  if (direct) return direct;
  const segments = trimmed.split("/").map(decodeTrim).filter(Boolean);
  if (segments.length === 0) return null;
  const head = (segments[0] ?? "").toLowerCase();
  const target =
    (head === "contact" || head === "npub") && segments[1]
      ? segments[1]
      : (segments[0] ?? "");
  return normalizeStrictNpub(target);
};

const collectCandidatesFromUrl = (
  rawUrl: string,
  scheme: "cashu" | "nostr",
  schemePrefix: RegExp,
  queryKeys: readonly string[],
  fromLocation: (
    host: string,
    segments: readonly string[],
  ) => readonly string[],
): string[] => {
  const candidates: string[] = [];
  try {
    const url = new URL(rawUrl);
    if (url.protocol.toLowerCase() !== `${scheme}:`) return [];
    for (const key of queryKeys) {
      const value = decodeTrim(url.searchParams.get(key) ?? "");
      if (value) candidates.push(value);
    }
    const host = decodeTrim(url.host);
    const segments = url.pathname.split("/").map(decodeTrim).filter(Boolean);
    candidates.push(...fromLocation(host, segments));
  } catch {
    // Fall back to manual extraction below for non-standard scheme URLs.
  }
  const manual = rawUrl.replace(schemePrefix, "").trim().split("?")[0]?.trim();
  if (manual) candidates.push(manual.replace(/^\/+/, ""));
  return candidates;
};

const isNostrPathHead = (value: string): boolean => {
  const lower = value.toLowerCase();
  return lower === "contact" || lower === "npub";
};

const firstMatch = (
  rawUrl: string,
  candidates: readonly string[],
  extract: (candidate: string) => string | null,
  prefix: string,
): NativeDeepLinkScanText | null => {
  for (const candidate of candidates) {
    const value = extract(candidate);
    if (value) return { kind: "scan-text", rawUrl, text: `${prefix}${value}` };
  }
  return null;
};

export const parseNativeDeepLinkUrl = (
  rawUrl: string,
): NativeDeepLinkScanText | null => {
  const normalized = rawUrl.trim();
  if (!normalized) return null;

  if (NOSTR_SCHEME.test(normalized)) {
    const candidates = collectCandidatesFromUrl(
      normalized,
      "nostr",
      NOSTR_SCHEME,
      ["npub", "nostr", "uri"],
      (host, segments) => {
        const out: string[] = [];
        const first = segments[0] ?? "";
        if (host) out.push(isNostrPathHead(host) && first ? first : host);
        if (isNostrPathHead(first) && segments[1]) out.push(segments[1]);
        else if (first && (!host || isNostrPathHead(host))) out.push(first);
        return out;
      },
    );
    return firstMatch(
      normalized,
      candidates,
      extractNpubFromCandidate,
      "nostr:",
    );
  }

  if (CASHU_SCHEME.test(normalized)) {
    const candidates = collectCandidatesFromUrl(
      normalized,
      "cashu",
      CASHU_SCHEME,
      ["cashu", "token", "cashutoken", "cashu_token", "uri", "t"],
      (host, segments) => [host, segments[0] ?? ""].filter(Boolean),
    );
    return firstMatch(
      normalized,
      candidates,
      normalizeStrictCashuToken,
      "cashu:",
    );
  }

  const shared = parseProfileShareUrl(normalized);
  if (shared?.kind === "npub") {
    return {
      kind: "scan-text",
      rawUrl: normalized,
      text: `nostr:${shared.npub}`,
    };
  }
  if (NOSTR_CONNECT_SCHEME.test(normalized)) {
    return { kind: "scan-text", rawUrl: normalized, text: normalized };
  }
  return null;
};
