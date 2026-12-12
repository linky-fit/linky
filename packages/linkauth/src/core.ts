import { sha256 } from "@noble/hashes/sha2.js";
import { decrypt, encrypt, getConversationKey } from "nostr-tools/nip44";
import {
  finalizeEvent,
  generateSecretKey,
  verifyEvent,
} from "nostr-tools/pure";
import { bytesToHex } from "nostr-tools/utils";
import type { Event } from "nostr-tools";

export const LINKAUTH_KIND = 24139;
export const LINKAUTH_PERMISSION = `sign_event:${LINKAUTH_KIND}`;
export const LINKAUTH_WRAP_KIND = 1059;
export const DOMAIN_DOCUMENT_PATH = "/.well-known/linkauth.json";
export const RESULT_KEY = "linkauth";
export const ERROR_KEY = "linkauth_error";

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);
// Refuse control, line-separator and format characters except ZWNJ and ZWJ.
const BAD_NAME = /[\p{Cc}\p{Zl}\p{Zp}]|(?![\u200C\u200D])\p{Cf}/u;
const PROBE = new Uint8Array(32).fill(1);
const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });

export interface LinkauthTemplate {
  kind: number;
  tags: string[][];
  content: string;
}
export interface LinkauthAssertion extends LinkauthTemplate {
  id: string;
  pubkey: string;
  created_at: number;
  sig: string;
}
export interface LinkauthDomain {
  name: string;
  icon: string | null;
  pubkey: string;
  relays: string[];
  callbacks: string[];
}
export type DomainDocumentProblem =
  | "not-an-object"
  | "bad-version"
  | "bad-name"
  | "bad-icon"
  | "bad-pubkey"
  | "bad-relays"
  | "bad-callbacks";
export type DomainDocumentResult =
  | { ok: true; domain: LinkauthDomain }
  | { ok: false; problem: DomainDocumentProblem };
export type LinkauthFetch = (u: string, i: RequestInit) => Promise<Response>;
export interface FetchDomainOptions {
  fetch?: LinkauthFetch;
  timeoutMs?: number;
}
export type DomainFailure =
  | "invalid-origin"
  | "unreachable"
  | "too-large"
  | "invalid-json"
  | `invalid-document:${DomainDocumentProblem}`;
export type FetchDomainResult =
  | { ok: true; domain: LinkauthDomain }
  | { ok: false; reason: DomainFailure };

export const nowSeconds = (): number => Math.floor(Date.now() / 1000);
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const parseJson = (s: string): unknown => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};
const isHex = (v: unknown, n: number): v is string =>
  typeof v === "string" && v.length === n && /^[0-9a-f]+$/.test(v);
const parseUrl = (v: unknown): URL | null => {
  if (typeof v !== "string") return null;
  try {
    const u = new URL(v);
    return !u.username && !u.password ? u : null;
  } catch {
    return null;
  }
};
const toB64Url = (b: Uint8Array): string =>
  btoa(String.fromCharCode(...b))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

export const isLinkauthAssertion = (v: unknown): v is LinkauthAssertion =>
  isRecord(v) &&
  isHex(v.id, 64) &&
  isHex(v.pubkey, 64) &&
  isHex(v.sig, 128) &&
  Number.isInteger(v.created_at) &&
  Number.isInteger(v.kind) &&
  typeof v.content === "string" &&
  Array.isArray(v.tags) &&
  v.tags.every(
    (t) => Array.isArray(t) && t.every((x) => typeof x === "string"),
  );
export const encodeAssertion = (a: LinkauthAssertion): string =>
  toB64Url(enc.encode(JSON.stringify(a)));
export const decodeAssertion = (s: string): LinkauthAssertion | null => {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const b = atob(s.replaceAll("-", "+").replaceAll("_", "/"));
    const v = parseJson(dec.decode(Uint8Array.from(b, (c) => c.charCodeAt(0))));
    return isLinkauthAssertion(v) ? v : null;
  } catch {
    return null;
  }
};
export const timingSafeEqual = (a: string, b: string): boolean => {
  const [x, y] = [enc.encode(a), enc.encode(b)];
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i += 1)
    d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
};
export const normalizeAudience = (v: string): string | null => {
  const u = parseUrl(v);
  if (!u) return null;
  const ok =
    u.protocol === "https:" ||
    (u.protocol === "http:" && LOCAL.has(u.hostname));
  return ok ? u.origin : null;
};
export const requireAudience = (v: string): string => {
  const a = normalizeAudience(v);
  if (!a) throw new TypeError("linkauth: invalid audience");
  return a;
};
export const createNonce = (): string =>
  toB64Url(crypto.getRandomValues(new Uint8Array(32)));
export const isNonce = (v: string): boolean =>
  /^[A-Za-z0-9_-]{22,128}$/.test(v);
export const requireNonce = (v: string): string => {
  if (!isNonce(v)) throw new TypeError("linkauth: invalid nonce");
  return v;
};
/** Clean copy avoids trusting a cached `verified` marker on the input object. */
export const hasValidSignature = (e: Event): boolean => {
  const { id, pubkey, created_at, kind, tags, content, sig } = e;
  return verifyEvent({ id, pubkey, created_at, kind, tags, content, sig });
};
export const authTemplate = (args: {
  audience: string;
  nonce: string;
}): LinkauthTemplate => ({
  kind: LINKAUTH_KIND,
  tags: [
    ["linky", "auth"],
    ["audience", args.audience],
    ["nonce", args.nonce],
  ],
  content: `Log in to ${args.audience}`,
});
export const sameTemplate = (a: LinkauthTemplate, b: LinkauthTemplate) =>
  JSON.stringify([a.kind, a.tags, a.content]) ===
  JSON.stringify([b.kind, b.tags, b.content]);
export const readAuthTemplate = (
  t: LinkauthTemplate,
): { audience: string; nonce: string } | null => {
  const [audience, nonce] = [t.tags[1]?.[1], t.tags[2]?.[1]];
  if (!audience || !nonce || normalizeAudience(audience) !== audience)
    return null;
  const ok =
    isNonce(nonce) && sameTemplate(t, authTemplate({ audience, nonce }));
  return ok ? { audience, nonce } : null;
};
export const isCanonicalAuthTemplate = (t: LinkauthTemplate, a: string) => {
  const norm = normalizeAudience(a);
  return norm !== null && readAuthTemplate(t)?.audience === norm;
};

const urlOn = (o: string, v: unknown): string | null => {
  const u = parseUrl(v);
  return u?.origin === o ? u.href : null;
};
export const plainCallback = (o: string, v: unknown): string | null =>
  typeof v === "string" && !/[?#]/.test(v) ? urlOn(o, v) : null;
const isUsableKey = (v: unknown): v is string => {
  if (!isHex(v, 64)) return false;
  try {
    getConversationKey(PROBE, v);
    return true;
  } catch {
    return false;
  }
};
const listOf = (
  v: unknown,
  max: number,
  fn: (x: unknown) => string | null,
): string[] | null => {
  if (!Array.isArray(v) || v.length < 1 || v.length > max) return null;
  const out = v.map(fn);
  return out.every((x) => x !== null) ? out : null;
};

export const parseDomainDocument = (
  v: unknown,
  origin: string,
): DomainDocumentResult => {
  if (normalizeAudience(origin) !== origin)
    throw new TypeError("linkauth: invalid origin");
  const bad = (problem: DomainDocumentProblem): DomainDocumentResult => ({
    ok: false,
    problem,
  });
  if (!isRecord(v)) return bad("not-an-object");
  if (v.version !== 1) return bad("bad-version");
  const { name, icon, pubkey } = v;
  const badName = typeof name !== "string" || !name.trim() || name.length > 100;
  if (badName || BAD_NAME.test(name)) return bad("bad-name");
  const iconHref = icon == null ? null : urlOn(origin, icon);
  if (icon != null && !iconHref) return bad("bad-icon");
  if (!isUsableKey(pubkey)) return bad("bad-pubkey");
  const ws = origin.startsWith("http:");
  const relays = listOf(v.relays, 5, (x) => {
    if (typeof x !== "string" || x.includes("#")) return null;
    const u = parseUrl(x);
    return u && (u.protocol === "wss:" || (ws && u.protocol === "ws:"))
      ? x
      : null;
  });
  if (!relays) return bad("bad-relays");
  const callbacks = listOf(v.callbacks, 10, (x) => plainCallback(origin, x));
  if (!callbacks) return bad("bad-callbacks");
  return {
    ok: true,
    domain: { name: name.trim(), icon: iconHref, pubkey, relays, callbacks },
  };
};
const readLimited = async (res: Response): Promise<Uint8Array | null> => {
  if (Number(res.headers.get("content-length")) > 4096) return null;
  const r = res.body?.getReader();
  if (!r) return new Uint8Array(0);
  const buf = new Uint8Array(4096);
  for (let n = 0; ; ) {
    const { done, value } = await r.read();
    if (done) return buf.subarray(0, n);
    if (n + value.byteLength > 4096) {
      void r.cancel();
      return null;
    }
    buf.set(value, n);
    n += value.byteLength;
  }
};
export const fetchDomainDocument = async (
  origin: string,
  options: FetchDomainOptions = {},
): Promise<FetchDomainResult> => {
  const fail = (reason: DomainFailure): FetchDomainResult => ({
    ok: false,
    reason,
  });
  const norm = normalizeAudience(origin);
  if (!norm) return fail("invalid-origin");
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  let body: Uint8Array | null;
  try {
    const res = await doFetch(`${norm}${DOMAIN_DOCUMENT_PATH}`, {
      method: "GET",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(options.timeoutMs ?? 5000),
    });
    if (!res.ok) return fail("unreachable");
    body = await readLimited(res);
  } catch {
    return fail("unreachable");
  }
  if (!body) return fail("too-large");
  let json: unknown;
  try {
    json = JSON.parse(dec.decode(body));
  } catch {
    return fail("invalid-json");
  }
  const p = parseDomainDocument(json, norm);
  return p.ok ? p : fail(`invalid-document:${p.problem}`);
};
export const nonceHash = (nonce: string): string =>
  bytesToHex(sha256(enc.encode(nonce)));
export const wrapAssertion = (
  assertion: LinkauthAssertion,
  domainPubkey: string,
): Event => {
  if (!isLinkauthAssertion(assertion))
    throw new TypeError("linkauth: malformed assertion");
  const login = readAuthTemplate(assertion);
  if (!login) throw new TypeError("linkauth: not a login assertion");
  const now = nowSeconds();
  const key = generateSecretKey();
  try {
    const tags = [
      ["p", domainPubkey],
      ["x", nonceHash(login.nonce)],
      ["expiration", String(now + 600)],
    ];
    const content = encrypt(
      JSON.stringify(assertion),
      getConversationKey(key, domainPubkey),
    );
    return finalizeEvent(
      { kind: LINKAUTH_WRAP_KIND, created_at: now, tags, content },
      key,
    );
  } finally {
    key.fill(0);
  }
};
export const unwrapAssertion = (
  wrap: Event,
  secretKey: Uint8Array,
): LinkauthAssertion | null => {
  if (wrap.kind !== LINKAUTH_WRAP_KIND || !hasValidSignature(wrap)) return null;
  try {
    const v = parseJson(
      decrypt(wrap.content, getConversationKey(secretKey, wrap.pubkey)),
    );
    if (!isLinkauthAssertion(v)) return null;
    const login = readAuthTemplate(v);
    const h = login ? nonceHash(login.nonce) : null;
    return h && wrap.tags.some(([k, val]) => k === "x" && val === h) ? v : null;
  } catch {
    return null;
  }
};
