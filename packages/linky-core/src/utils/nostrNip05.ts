import { isRecord } from "./unknown";
import { asNonEmptyString } from "./validation";
import { encodeNpub, parsePubkey, RelayUrl } from "@linky-fit/linkstr";
import { Schema } from "effect";
import { stripNostrUriPrefix } from "./nostrNpub";

export const DEFAULT_NIP05_DOMAIN = "linky.fit";

const NIP05_LOCAL_PART_RE = /^[a-z0-9._-]+$/i;
const NIP05_DOMAIN_RE = /^[a-z0-9.-]+$/i;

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
      relays: RelayUrl[];
    }
  | { identifier: Nip05Identifier; kind: "not_found" }
  | { identifier: Nip05Identifier; kind: "error"; message: string }
  | { kind: "none" };

const looksLikeDirectNpub = (value: string): boolean => {
  const normalized = stripNostrUriPrefix(value);
  const atIndex = normalized.lastIndexOf("@");
  const candidate = atIndex >= 0 ? normalized.slice(0, atIndex) : normalized;
  return /^npub1/i.test(candidate.trim());
};

const normalizeLocalPart = (value: string): string | null => {
  const localPart = value.trim().toLowerCase();
  if (!localPart) return null;
  if (!NIP05_LOCAL_PART_RE.test(localPart)) return null;
  return localPart;
};

const normalizeDomain = (value: string): string | null => {
  const domain = value.trim().toLowerCase();
  if (!domain) return null;
  if (!NIP05_DOMAIN_RE.test(domain)) return null;
  if (domain.includes("..")) return null;

  try {
    const url = new URL(`https://${domain}`);
    if (url.hostname !== domain) return null;
    return domain;
  } catch {
    return null;
  }
};

export const parseNip05IdentifierInput = (
  value: string,
): Nip05Identifier | null => {
  const input = stripNostrUriPrefix(value);
  if (!input) return null;
  if (looksLikeDirectNpub(input)) return null;

  const atIndex = input.indexOf("@");
  if (atIndex >= 0) {
    if (atIndex !== input.lastIndexOf("@")) return null;

    const localPart = normalizeLocalPart(input.slice(0, atIndex));
    const domain = normalizeDomain(input.slice(atIndex + 1));
    if (!localPart || !domain) return null;

    return {
      domain,
      identifier: `${localPart}@${domain}`,
      localPart,
    };
  }

  const localPart = normalizeLocalPart(input);
  if (!localPart) return null;

  return {
    domain: DEFAULT_NIP05_DOMAIN,
    identifier: `${localPart}@${DEFAULT_NIP05_DOMAIN}`,
    localPart,
  };
};

const parseDefaultDomainLocalPart = (value: string): string | null => {
  const input = stripNostrUriPrefix(value);
  const atIndex = input.indexOf("@");
  if (atIndex < 0 || atIndex !== input.lastIndexOf("@")) return null;

  const localPart = normalizeLocalPart(input.slice(0, atIndex));
  const domain = normalizeDomain(input.slice(atIndex + 1));
  return domain === DEFAULT_NIP05_DOMAIN ? localPart : null;
};

/** The handle of a bought linky.fit name; `npub…@linky.fit` addresses get none, as linky.fit verifies only bought names. */
export const getDefaultNip05IdentifierFromAddress = (
  value: string,
): string | null => {
  const localPart = parseDefaultDomainLocalPart(value);
  if (!localPart || looksLikeDirectNpub(localPart)) return null;

  return `${localPart}@${DEFAULT_NIP05_DOMAIN}`;
};

/** Whether `nip05` is an `npub…@linky.fit` handle, which linky.fit never verifies. */
export const isNpubDefaultNip05 = (nip05: string): boolean => {
  const localPart = parseDefaultDomainLocalPart(nip05);
  return localPart !== null && looksLikeDirectNpub(localPart);
};

/** The nip05 a profile publishes with this lightning address; a handle from another domain survives. */
export const getProfileNip05 = (
  lightningAddress: string,
  previousNip05: string | undefined,
): string | undefined =>
  getDefaultNip05IdentifierFromAddress(lightningAddress) ??
  (previousNip05 && !parseDefaultDomainLocalPart(previousNip05)
    ? previousNip05
    : undefined);

const readRelays = (value: unknown, pubkeyHex: string): RelayUrl[] => {
  if (!isRecord(value)) return [];

  const rawList = value[pubkeyHex];
  if (!Array.isArray(rawList)) return [];

  const out: RelayUrl[] = [];
  const seen = new Set<string>();

  for (const item of rawList) {
    const relay = asNonEmptyString(item);
    if (!relay || !isRelayUrl(relay)) continue;
    if (seen.has(relay)) continue;
    seen.add(relay);
    out.push(relay);
  }

  return out;
};

/** `proxyOrigin` is `AppConfig.lnurlProxyOrigin`: empty is the page's own origin, null has no proxy. */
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
  };
  if (signal) init.signal = signal;
  try {
    return await fetch(url, init);
  } catch (error) {
    if (signal?.aborted || proxyOrigin === null) throw error;
    // Some NIP-05 hosts send CORS headers browsers reject (e.g. primal.net's
    // duplicated `*`), so retry through Linky's JSON proxy.
    return fetch(
      `${proxyOrigin}/api/lnurlp?url=${encodeURIComponent(url.toString())}`,
      init,
    );
  }
};

const resolveNip05Identifier = async (
  identifier: Nip05Identifier,
  options: Nip05ResolveOptions = {},
): Promise<Nip05ResolutionResult> => {
  if (options?.signal?.aborted) return { identifier, kind: "not_found" };

  const url = new URL(`https://${identifier.domain}/.well-known/nostr.json`);
  url.searchParams.set("name", identifier.localPart);

  try {
    const response = await fetchNostrJson(url, options);
    if (!response.ok || response.type === "opaqueredirect") {
      return { identifier, kind: "not_found" };
    }

    const body: unknown = await response.json();
    if (!isRecord(body)) return { identifier, kind: "not_found" };

    const names = body.names;
    if (!isRecord(names)) return { identifier, kind: "not_found" };

    const rawPubkey = asNonEmptyString(names[identifier.localPart]);
    const pubkeyHex = parsePubkey(rawPubkey?.toLowerCase() ?? "");
    if (!pubkeyHex) {
      return { identifier, kind: "not_found" };
    }

    return {
      identifier,
      kind: "resolved",
      npub: encodeNpub(pubkeyHex),
      relays: readRelays(body.relays, pubkeyHex),
    };
  } catch (error) {
    if (options?.signal?.aborted) return { identifier, kind: "not_found" };
    return {
      identifier,
      kind: "error",
      message: String(error ?? "unknown"),
    };
  }
};

export const resolveNip05Input = async (
  value: string,
  options?: Nip05ResolveOptions,
): Promise<Nip05ResolutionResult> => {
  const identifier = parseNip05IdentifierInput(value);
  if (!identifier) return { kind: "none" };
  return resolveNip05Identifier(identifier, options);
};

export const resolveVerifiedNip05Identifier = async (
  value: string,
  expectedNpub: string,
  options?: Nip05ResolveOptions,
): Promise<string | null> => {
  const normalizedExpectedNpub = expectedNpub.trim().toLowerCase();
  if (!normalizedExpectedNpub) return null;

  const result = await resolveNip05Input(value, options);
  if (result.kind !== "resolved") return null;
  if (result.npub.toLowerCase() !== normalizedExpectedNpub) return null;

  return result.identifier.identifier;
};
