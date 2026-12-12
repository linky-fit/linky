import * as core from "../core.js";
import type {
  DomainFailure,
  FetchDomainOptions,
  LinkauthAssertion,
  LinkauthTemplate,
} from "../core.js";

export {
  fetchDomainDocument,
  isCanonicalAuthTemplate,
  LINKAUTH_KIND,
  LINKAUTH_PERMISSION,
  LINKAUTH_WRAP_KIND,
  normalizeAudience,
  wrapAssertion,
} from "../core.js";
export type {
  DomainFailure,
  FetchDomainOptions,
  FetchDomainResult,
  LinkauthFetch,
} from "../core.js";

export interface LinkauthLink {
  audience: string;
  nonce: string;
  callback: string | null;
}
export interface LinkauthLogin {
  audience: string;
  nonce: string;
  template: LinkauthTemplate;
  domain: {
    name: string;
    icon: string | null;
    pubkey: string;
    relays: string[];
  };
  delivery:
    | { kind: "callback"; url: string }
    | { kind: "nostr"; pubkey: string; relays: string[] };
}
export type ResolveLinkauthResult =
  | { ok: true; login: LinkauthLogin }
  | {
      ok: false;
      reason:
        | "not-a-linkauth-link"
        | "malformed-link"
        | "unverified-domain"
        | "callback-not-listed";
      detail?: DomainFailure;
    };

const frag = (s: string) => {
  const t = s.trim();
  const i = t.indexOf("#");
  return i === -1 ? t : t.slice(i + 1);
};
const one = (p: URLSearchParams, k: string) => {
  const v = p.getAll(k);
  return v.length === 1 ? (v[0] ?? null) : null;
};
export const isLinkauthLink = (text: string): boolean =>
  frag(text).startsWith("linkauth?");
export const parseLinkauthLink = (text: string): LinkauthLink | null => {
  const f = frag(text);
  if (!f.startsWith("linkauth?")) return null;
  const p = new URLSearchParams(f.slice(9));
  const [o, n] = [one(p, "o"), one(p, "n")];
  if (!o || !n || !core.isNonce(n) || core.normalizeAudience(o) !== o)
    return null;
  if (!p.has("cb")) return { audience: o, nonce: n, callback: null };
  const cb = core.plainCallback(o, one(p, "cb"));
  return cb ? { audience: o, nonce: n, callback: cb } : null;
};
export const resolveLinkauthLink = async (
  text: string,
  options: FetchDomainOptions = {},
): Promise<ResolveLinkauthResult> => {
  const link = parseLinkauthLink(text);
  if (!link) {
    const reason = isLinkauthLink(text)
      ? "malformed-link"
      : "not-a-linkauth-link";
    return { ok: false, reason };
  }
  const fetched = await core.fetchDomainDocument(link.audience, options);
  if (!fetched.ok)
    return { ok: false, reason: "unverified-domain", detail: fetched.reason };
  const { callbacks, ...domain } = fetched.domain;
  if (link.callback && !callbacks.includes(link.callback))
    return { ok: false, reason: "callback-not-listed" };
  const { audience, nonce, callback } = link;
  const delivery: LinkauthLogin["delivery"] = callback
    ? { kind: "callback", url: callback }
    : { kind: "nostr", pubkey: domain.pubkey, relays: domain.relays };
  const template = core.authTemplate({ audience, nonce });
  return { ok: true, login: { audience, nonce, template, domain, delivery } };
};
export const buildCallbackUrl = (
  callback: string,
  result: LinkauthAssertion | "denied",
): string => {
  if (!core.normalizeAudience(callback))
    throw new TypeError("linkauth: invalid callback");
  const u = new URL(callback);
  u.hash =
    result === "denied"
      ? `${core.ERROR_KEY}=denied`
      : `${core.RESULT_KEY}=${core.encodeAssertion(result)}`;
  return u.toString();
};
