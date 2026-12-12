import { encodeNpub, parsePubkey, RelayUrl } from "@linky-fit/linkstr";
import { Schema } from "effect";
import { stripNostrUriPrefix } from "./nostrNpub";
import { isRecord } from "./unknown";
import { asNonEmptyString } from "./validation";

export const DEFAULT_NIP05_DOMAIN = "linky.fit";
const LOCAL_PART_RE = /^[a-z0-9._-]+$/i;
const DOMAIN_RE = /^[a-z0-9.-]+$/i;
const isRelayUrl = Schema.is(RelayUrl);

interface Nip05Identifier {
  domain: string;
  identifier: string;
  localPart: string;
}

type Nip05ResolutionResult =
  | {
      identifier: Nip05Identifier;
      kind: "resolved";
      npub: string;
      relays: string[];
    }
  | { identifier: Nip05Identifier; kind: "not_found" }
  | { identifier: Nip05Identifier; kind: "error"; message: string }
  | { kind: "none" };

const looksLikeDirectNpub = (value: string): boolean => {
  const normalized = stripNostrUriPrefix(value);
  const at = normalized.lastIndexOf("@");
  return /^npub1/i.test(
    (at >= 0 ? normalized.slice(0, at) : normalized).trim(),
  );
};

const normalizeLocalPart = (value: string): string | null => {
  const local = value.trim().toLowerCase();
  return local && LOCAL_PART_RE.test(local) ? local : null;
};

const normalizeDomain = (value: string): string | null => {
  const domain = value.trim().toLowerCase();
  if (!domain || !DOMAIN_RE.test(domain) || domain.includes("..")) return null;
  try {
    return new URL(`https://${domain}`).hostname === domain ? domain : null;
  } catch {
    return null;
  }
};

export const parseNip05IdentifierInput = (
  value: string,
): Nip05Identifier | null => {
  const input = stripNostrUriPrefix(value);
  if (!input || looksLikeDirectNpub(input)) return null;
  const at = input.indexOf("@");
  if (at >= 0) {
    if (at !== input.lastIndexOf("@")) return null;
    const localPart = normalizeLocalPart(input.slice(0, at));
    const domain = normalizeDomain(input.slice(at + 1));
    return localPart && domain
      ? { domain, identifier: `${localPart}@${domain}`, localPart }
      : null;
  }
  const localPart = normalizeLocalPart(input);
  return localPart
    ? {
        domain: DEFAULT_NIP05_DOMAIN,
        identifier: `${localPart}@${DEFAULT_NIP05_DOMAIN}`,
        localPart,
      }
    : null;
};

const parseDefaultDomainLocalPart = (value: string): string | null => {
  const input = stripNostrUriPrefix(value);
  const at = input.indexOf("@");
  if (at < 0 || at !== input.lastIndexOf("@")) return null;
  const localPart = normalizeLocalPart(input.slice(0, at));
  return normalizeDomain(input.slice(at + 1)) === DEFAULT_NIP05_DOMAIN
    ? localPart
    : null;
};

const getDefaultNip05IdentifierFromAddress = (value: string): string | null => {
  const localPart = parseDefaultDomainLocalPart(value);
  return localPart && !looksLikeDirectNpub(localPart)
    ? `${localPart}@${DEFAULT_NIP05_DOMAIN}`
    : null;
};

export const isNpubDefaultNip05 = (nip05: string): boolean => {
  const localPart = parseDefaultDomainLocalPart(nip05);
  return localPart !== null && looksLikeDirectNpub(localPart);
};

export const getProfileNip05 = (
  lightningAddress: string,
  previousNip05: string | undefined,
): string | undefined =>
  getDefaultNip05IdentifierFromAddress(lightningAddress) ??
  (previousNip05 && !parseDefaultDomainLocalPart(previousNip05)
    ? previousNip05
    : undefined);

const readRelays = (value: unknown, pubkeyHex: string): string[] => {
  const rawList = isRecord(value) ? value[pubkeyHex] : null;
  if (!Array.isArray(rawList)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawList) {
    const relay = asNonEmptyString(item);
    if (relay && isRelayUrl(relay) && !seen.has(relay)) {
      seen.add(relay);
      out.push(relay);
    }
  }
  return out;
};

export interface Nip05ResolveOptions {
  readonly signal?: AbortSignal;
  readonly proxyOrigin?: string | null;
}

const fetchNostrJson = async (
  url: URL,
  { signal, proxyOrigin = "" }: Nip05ResolveOptions,
): Promise<Response> => {
  const init: RequestInit = {
    headers: { Accept: "application/json" },
    redirect: "manual",
    ...(signal ? { signal } : {}),
  };
  try {
    return await fetch(url, init);
  } catch (error) {
    if (signal?.aborted || proxyOrigin === null) throw error;
    return fetch(
      `${proxyOrigin}/api/lnurlp?url=${encodeURIComponent(url.toString())}`,
      init,
    );
  }
};

export const resolveNip05Input = async (
  value: string,
  options: Nip05ResolveOptions = {},
): Promise<Nip05ResolutionResult> => {
  const identifier = parseNip05IdentifierInput(value);
  if (!identifier) return { kind: "none" };
  if (options.signal?.aborted) return { identifier, kind: "not_found" };

  const url = new URL(`https://${identifier.domain}/.well-known/nostr.json`);
  url.searchParams.set("name", identifier.localPart);
  try {
    const response = await fetchNostrJson(url, options);
    if (!response.ok || response.type === "opaqueredirect") {
      return { identifier, kind: "not_found" };
    }
    const body: unknown = await response.json();
    const names = isRecord(body) ? body.names : null;
    if (!isRecord(body) || !isRecord(names)) {
      return { identifier, kind: "not_found" };
    }
    const pubkeyHex = parsePubkey(
      asNonEmptyString(names[identifier.localPart])?.toLowerCase() ?? "",
    );
    if (!pubkeyHex) return { identifier, kind: "not_found" };
    return {
      identifier,
      kind: "resolved",
      npub: encodeNpub(pubkeyHex),
      relays: readRelays(body.relays, pubkeyHex),
    };
  } catch (error) {
    if (options.signal?.aborted) return { identifier, kind: "not_found" };
    return { identifier, kind: "error", message: String(error ?? "unknown") };
  }
};

export const resolveVerifiedNip05Identifier = async (
  value: string,
  expectedNpub: string,
  options?: Nip05ResolveOptions,
): Promise<string | null> => {
  const expected = expectedNpub.trim().toLowerCase();
  if (!expected) return null;
  const result = await resolveNip05Input(value, options);
  return result.kind === "resolved" && result.npub.toLowerCase() === expected
    ? result.identifier.identifier
    : null;
};
