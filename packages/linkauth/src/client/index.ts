import { decrypt, encrypt, getConversationKey } from "nostr-tools/nip44";
import { SimplePool } from "nostr-tools/pool";
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
} from "nostr-tools/pure";
import { bytesToHex } from "nostr-tools/utils";
import type { Event, Filter } from "nostr-tools";
import * as core from "../core.js";
import type { LinkauthAssertion } from "../core.js";

export type { LinkauthAssertion } from "../core.js";

const SIGNER_URLS = {
  production: "https://app.linky.fit",
  nightly: "https://nightly.app.linky.fit",
} as const;
const NIP46_KIND = 24133;

export type LinkauthErrorCode =
  | "cancelled"
  | "timeout"
  | "relays-unreachable"
  | "refused";
export class LinkauthError extends Error {
  readonly code: LinkauthErrorCode;
  constructor(code: LinkauthErrorCode, message: string) {
    super(message);
    this.name = "LinkauthError";
    this.code = code;
  }
}
export interface LinkauthLinksOptions {
  audience: string;
  nonce: string;
  callbackUrl: string;
  signerApp?: keyof typeof SIGNER_URLS;
  signerAppUrl?: string;
}
export interface LinkauthLinks {
  openUrl: string;
  qrUrl: string;
}
export type LinkauthCallback =
  | { assertion: LinkauthAssertion }
  | { error: "denied" | "invalid" };
export interface LinkauthRelayPool {
  subscribeMany(
    relays: string[],
    filter: Filter,
    params: {
      onevent: (event: Event) => void;
      oneose?: () => void;
      onclose?: (reasons: { url: string; reason: string }[]) => void;
    },
  ): { close: (reason?: string) => void };
  publish(relays: string[], event: Event): Promise<string>[];
}
export interface Nip46LoginOptions {
  audience: string;
  nonce: string;
  name: string;
  image?: string;
  relays: readonly [string, ...string[]];
  connectTimeoutMs?: number;
  replyTimeoutMs?: number;
  pool?: LinkauthRelayPool;
  signal?: AbortSignal;
}
export interface Nip46Login {
  uri: string;
  ready: Promise<void>;
  assertion: Promise<LinkauthAssertion>;
  cancel: () => void;
}

const signerLink = (base: string, p: Record<string, string>): string => {
  const u = new URL(base);
  u.hash = `linkauth?${new URLSearchParams(p)}`;
  return u.toString();
};
export const linkauthLinks = (opts: LinkauthLinksOptions): LinkauthLinks => {
  const o = core.requireAudience(opts.audience);
  const cb = core.plainCallback(o, opts.callbackUrl);
  if (!cb) throw new TypeError("linkauth: invalid callbackUrl");
  const n = core.requireNonce(opts.nonce);
  const base = opts.signerAppUrl ?? SIGNER_URLS[opts.signerApp ?? "production"];
  return {
    openUrl: signerLink(base, { o, n, cb }),
    qrUrl: signerLink(base, { o, n }),
  };
};
export const readCallback = (s: string): LinkauthCallback | null => {
  const i = s.indexOf("#");
  if (i === -1 && (s.includes("://") || s.includes("?"))) return null;
  const p = new URLSearchParams(i === -1 ? s : s.slice(i + 1));
  const res = p.get(core.RESULT_KEY);
  if (res !== null) {
    const assertion = core.decodeAssertion(res);
    return assertion ? { assertion } : { error: "invalid" };
  }
  const err = p.get(core.ERROR_KEY);
  if (err === null) return null;
  return { error: err === "denied" ? "denied" : "invalid" };
};
export const clearCallback = (): void => {
  const next = `${location.pathname}${location.search}`;
  history.replaceState(history.state, "", next);
};
const randHex = () => bytesToHex(crypto.getRandomValues(new Uint8Array(16)));

export const connectNip46 = (opts: Nip46LoginOptions): Nip46Login => {
  const audience = core.requireAudience(opts.audience);
  const nonce = core.requireNonce(opts.nonce);
  const name = opts.name.trim();
  if (!name) throw new TypeError("linkauth: name is required");
  const relays = [...opts.relays];
  const tpl = core.authTemplate({ audience, nonce });
  let ownPool: SimplePool | undefined;
  const pool: LinkauthRelayPool = opts.pool ?? (ownPool = new SimplePool());
  const cKey = generateSecretKey();
  const cPub = getPublicKey(cKey);
  const secret = randHex();
  const q = new URLSearchParams({
    secret,
    perms: core.LINKAUTH_PERMISSION,
    name,
    url: audience,
    ...(opts.image === undefined ? {} : { image: opts.image }),
  });
  for (const r of relays) q.append("relay", r);
  const uri = `nostrconnect://${cPub}?${q}`;

  let cancel = () => {};
  let markReady = () => {};
  let failReady: (e: LinkauthError) => void = () => {};
  const ready = new Promise<void>((res, rej) => {
    markReady = res;
    failReady = rej;
  });
  ready.catch(() => {});

  const assertion = new Promise<LinkauthAssertion>((resolve, reject) => {
    let done = false;
    let signer: string | null = null;
    let reqId = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    let rTimer: ReturnType<typeof setTimeout> | undefined;
    let sub: { close: (reason?: string) => void } | undefined;
    const end = (settle: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(rTimer);
      opts.signal?.removeEventListener("abort", cancel);
      sub?.close("linkauth done");
      cKey.fill(0);
      ownPool?.destroy();
      settle();
    };
    const fail = (code: LinkauthErrorCode, msg: string) => {
      const err = new LinkauthError(code, msg);
      failReady(err);
      end(() => reject(err));
    };
    const arm = (ms: number, msg: string) => {
      clearTimeout(timer);
      timer = setTimeout(() => fail("timeout", msg), ms);
    };
    cancel = () => fail("cancelled", "login cancelled");

    const onevent = (ev: Event) => {
      if (done || ev.kind !== NIP46_KIND || !core.hasValidSignature(ev)) return;
      if (signer !== null && ev.pubkey !== signer) return;
      let raw: unknown;
      try {
        raw = core.parseJson(
          decrypt(ev.content, getConversationKey(cKey, ev.pubkey)),
        );
      } catch {
        return;
      }
      if (!core.isRecord(raw) || typeof raw.id !== "string") return;
      const res = typeof raw.result === "string" ? raw.result : undefined;
      const err = typeof raw.error === "string" ? raw.error : undefined;
      if (signer === null) {
        if (res === undefined || !core.timingSafeEqual(res, secret)) {
          if (err !== undefined) fail("refused", err);
          return;
        }
        signer = ev.pubkey;
        reqId = randHex();
        const at = core.nowSeconds();
        const params = [JSON.stringify({ ...tpl, created_at: at })];
        const msg = JSON.stringify({ id: reqId, method: "sign_event", params });
        const content = encrypt(msg, getConversationKey(cKey, signer));
        const req = finalizeEvent(
          { kind: NIP46_KIND, created_at: at, tags: [["p", signer]], content },
          cKey,
        );
        arm(opts.replyTimeoutMs ?? 60_000, "the signer did not reply in time");
        Promise.any(pool.publish(relays, req)).catch(() =>
          fail("relays-unreachable", "no relay accepted the sign request"),
        );
        return;
      }
      if (raw.id !== reqId) return;
      if (res === undefined)
        return fail("refused", err ?? "the signer refused");
      const signed = core.parseJson(res);
      const ok =
        core.isLinkauthAssertion(signed) &&
        core.hasValidSignature(signed) &&
        core.sameTemplate(signed, tpl);
      if (!ok) return fail("refused", "the signer returned a different event");
      markReady();
      end(() => resolve(signed));
    };

    if (opts.signal?.aborted) return cancel();
    opts.signal?.addEventListener("abort", cancel, { once: true });
    arm(opts.connectTimeoutMs ?? 300_000, "the signer did not connect in time");
    try {
      const filter = { kinds: [NIP46_KIND], "#p": [cPub] };
      sub = pool.subscribeMany(relays, filter, {
        onevent,
        // SimplePool fires eose before close when no relay opened; let close fail `ready`.
        oneose: () => queueMicrotask(() => !done && markReady()),
        onclose: () =>
          fail("relays-unreachable", "every relay closed the subscription"),
      });
      if (!done) rTimer = setTimeout(markReady, 5000);
    } catch {
      fail("relays-unreachable", "could not subscribe to the relays");
    }
  });
  assertion.catch(() => {});
  return { uri, ready, assertion, cancel: () => cancel() };
};
