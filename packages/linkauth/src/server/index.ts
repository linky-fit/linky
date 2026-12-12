import { SimplePool } from "nostr-tools/pool";
import { getPublicKey } from "nostr-tools/pure";
import type { Event, Filter } from "nostr-tools";
import * as core from "../core.js";

export interface LinkauthDomainDocument {
  version: 1;
  name: string;
  icon?: string;
  pubkey: string;
  relays: string[];
  callbacks: string[];
}
export interface DomainDocumentArgs {
  audience: string;
  name: string;
  icon?: string;
  pubkey: string;
  relays: readonly string[];
  callbacks: readonly string[];
}
export interface VerifyExpectation {
  audience: string;
  nonce: string;
  now?: number;
  maxAgeSeconds?: number;
}
export type LinkauthFailureReason =
  | "malformed"
  | "bad-signature"
  | "wrong-kind"
  | "wrong-template"
  | "wrong-audience"
  | "wrong-nonce"
  | "expired"
  | "from-future";
export type VerifyResult =
  | { ok: true; pubkey: string; createdAt: number }
  | { ok: false; reason: LinkauthFailureReason };
export interface LinkauthQueryPool {
  querySync(
    relays: string[],
    filter: Filter,
    params?: { maxWait?: number },
  ): Promise<Event[]>;
}
export interface ReceiveOptions {
  secretKey: Uint8Array;
  relays: readonly string[];
  audience: string;
  nonce: string;
  now?: number;
  maxAgeSeconds?: number;
  maxWaitMs?: number;
  pool?: LinkauthQueryPool;
}
export type ReceiveResult =
  | VerifyResult
  | { ok: false; reason: "not-delivered" };

export const publicKeyOf = (sk: Uint8Array): string => getPublicKey(sk);
export const domainDocument = (
  a: DomainDocumentArgs,
): LinkauthDomainDocument => {
  const origin = core.requireAudience(a.audience);
  const doc: LinkauthDomainDocument = {
    version: 1,
    name: a.name,
    ...(a.icon === undefined ? {} : { icon: a.icon }),
    pubkey: a.pubkey,
    relays: [...a.relays],
    callbacks: [...a.callbacks],
  };
  const p = core.parseDomainDocument(doc, origin);
  if (!p.ok)
    throw new TypeError(`linkauth: invalid domain document: ${p.problem}`);
  return doc;
};
export const verifyLinkauth = (
  assertion: unknown,
  expected: VerifyExpectation,
): VerifyResult => {
  const audience = core.requireAudience(expected.audience);
  const nonce = core.requireNonce(expected.nonce);
  const no = (reason: LinkauthFailureReason): VerifyResult => ({
    ok: false,
    reason,
  });
  const ev =
    typeof assertion === "string" ? core.parseJson(assertion) : assertion;
  if (!core.isLinkauthAssertion(ev)) return no("malformed");
  if (!core.hasValidSignature(ev)) return no("bad-signature");
  if (ev.kind !== core.LINKAUTH_KIND) return no("wrong-kind");
  const signed = core.readAuthTemplate(ev);
  if (!signed) return no("wrong-template");
  if (signed.audience !== audience) return no("wrong-audience");
  if (!core.timingSafeEqual(signed.nonce, nonce)) return no("wrong-nonce");
  const now = expected.now ?? core.nowSeconds();
  if (ev.created_at < now - (expected.maxAgeSeconds ?? 300))
    return no("expired");
  if (ev.created_at > now + 60) return no("from-future");
  return { ok: true, pubkey: ev.pubkey, createdAt: ev.created_at };
};
export const receiveLinkauth = async (
  opts: ReceiveOptions,
): Promise<ReceiveResult> => {
  const audience = core.requireAudience(opts.audience);
  const nonce = core.requireNonce(opts.nonce);
  const now = opts.now ?? core.nowSeconds();
  const maxAgeSeconds = opts.maxAgeSeconds ?? 300;
  const filter: Filter = {
    kinds: [core.LINKAUTH_WRAP_KIND],
    "#p": [getPublicKey(opts.secretKey)],
    "#x": [core.nonceHash(nonce)],
    since: now - maxAgeSeconds,
    until: now + 60,
    limit: 100,
  };
  let own: SimplePool | undefined;
  const pool = opts.pool ?? (own = new SimplePool());
  const params = { maxWait: opts.maxWaitMs ?? 5000 };
  const events = await pool
    .querySync([...opts.relays], filter, params)
    .finally(() => own?.destroy());
  let answer: VerifyResult | null = null;
  for (const ev of events) {
    const a = core.unwrapAssertion(ev, opts.secretKey);
    if (!a) continue;
    const res = verifyLinkauth(a, { audience, nonce, now, maxAgeSeconds });
    if (res.ok) return res;
    if (!answer && (res.reason === "expired" || res.reason === "from-future"))
      answer = res;
  }
  return answer ?? { ok: false, reason: "not-delivered" };
};
