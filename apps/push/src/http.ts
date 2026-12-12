import * as linkstr from "@linky-fit/linkstr";
import { isIP, isIPv4, SocketAddress } from "node:net";
import { resolve } from "node:path";
import { hashSecret, isRecord, parsePushEndpoint } from "./delivery";
import * as st from "./storage";

export const MAX_REQUEST_BODY_BYTES = 64 * 1024;
export type OwnershipProofInput = { pubkey: string; event: unknown };

export class RequestError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const normIp = (v: string) => {
  if (!isIP(v)) throw new Error("Expected IP");
  const family = isIPv4(v) ? "ipv4" : "ipv6";
  return new SocketAddress({ address: v, family }).address;
};

export function clientIp(
  peer: string | undefined,
  fwd: string | null,
  trusted: readonly string[],
) {
  if (!peer || !isIP(peer)) return "unknown";
  let cur = normIp(peer);
  if (!fwd || !trusted.includes(cur)) return cur;
  const hops = fwd.split(",").map((h) => h.trim());
  for (let i = hops.length - 1; i >= 0 && trusted.includes(cur); i -= 1) {
    if (!isIP(hops[i])) return normIp(peer);
    cur = normIp(hops[i]);
  }
  return cur;
}

function normRelay(v: string) {
  const u = new URL(v.includes("://") ? v : `wss://${v}`);
  const p = u.protocol;
  if (p === "http:" || p === "https:")
    u.protocol = p === "http:" ? "ws:" : "wss:";
  else if (p !== "ws:" && p !== "wss:") throw new Error(`Bad relay: ${v}`);
  u.pathname = u.pathname.replace(/\/+/g, "/").replace(/\/$/, "");
  if (u.port === (u.protocol === "ws:" ? "80" : "443")) u.port = "";
  u.searchParams.sort();
  u.hash = "";
  return u.toString();
}

export function loadConfig(env: Record<string, string | undefined>) {
  const get = (k: string) => env[`PUSH_${k}`];
  const csv = (s: string) =>
    s
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
  const req = (k: string, fb?: string) => {
    const v = get(k) ?? fb;
    if (!v?.trim()) throw new Error(`PUSH_${k} is required`);
    return v;
  };
  const int = (k: string, fb: number) => {
    const v = get(k);
    if (v === undefined) return fb;
    const n = Number.parseInt(v, 10);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`PUSH_${k} must be > 0`);
    return n;
  };
  const rate = (k: string, d: number) =>
    [
      int(`RATE_LIMIT_${k}_MAX`, d),
      int(`RATE_LIMIT_${k}_WINDOW_MS`, 60_000),
    ] as const;
  const sha = env.BUILD_COMMIT_SHA?.trim().toLowerCase().slice(0, 12) ?? "";
  const cors = csv(get("CORS_ORIGIN")?.trim() || "*");
  const relays = csv(
    get("DEFAULT_RELAYS")?.trim() || linkstr.DEFAULT_NOSTR_RELAYS.join(","),
  );
  const sub = rate("SUBSCRIBE", 20);
  return {
    port: int("PORT", 8787),
    storagePath: resolve(req("STORAGE_PATH", "./data/linky-push.sqlite")),
    buildCommitSha: /^[a-f0-9]+$/.test(sha) ? sha : "unknown",
    vapidSubject: req("VAPID_SUBJECT"),
    vapidPublicKey: req("VAPID_PUBLIC_KEY"),
    vapidPrivateKey: req("VAPID_PRIVATE_KEY"),
    firebaseServiceAccountJson:
      get("FIREBASE_SERVICE_ACCOUNT_JSON")?.trim() || null,
    expoAccessToken: get("EXPO_ACCESS_TOKEN")?.trim() || null,
    defaultRelays: [...new Set(relays.map(normRelay))],
    allowInsecureLocalhostRelays:
      get("ALLOW_INSECURE_LOCALHOST_RELAYS") === "1",
    corsOrigins: cors.includes("*")
      ? ["*"]
      : [...new Set(cors.map((v) => new URL(v).origin))],
    trustedProxyIps: csv(get("TRUSTED_PROXY_IPS") ?? "").map(normIp),
    challengeTtlMs: int("CHALLENGE_TTL_MS", 300_000),
    proofMaxAgeSeconds: int("PROOF_MAX_AGE_SECONDS", 300),
    maxPubkeys: int("MAX_PUBKEYS_PER_SUBSCRIPTION", 8),
    maxSubs: int("MAX_SUBSCRIPTIONS_PER_PUBKEY", 16),
    maxReminders: int("MAX_REMINDERS_PER_PUBKEY", 32),
    rates: {
      auth: rate("AUTH", 30),
      subscribe: sub,
      reminders: sub,
      unsubscribe: rate("UNSUBSCRIBE", 20),
    },
  };
}
export type PushServiceConfig = ReturnType<typeof loadConfig>;

export function createRateLimiter() {
  const buckets = new Map<string, { resetAt: number; hits: number }>();
  return {
    check(key: string, max: number, winMs: number, now: number) {
      const b = buckets.get(key);
      if (!b || b.resetAt <= now)
        return void buckets.set(key, { hits: 1, resetAt: now + winMs });
      if (b.hits >= max) fail(429, "rate_limited", "Too many requests");
      b.hits += 1;
    },
    prune: (now: number) => {
      for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
    },
  };
}

function fail(status: number, code: string, msg: string): never {
  throw new RequestError(status, code, msg);
}
function bad(msg: string, code = "invalid_request"): never {
  throw new RequestError(400, code, msg);
}
const rec = (v: unknown, m: string) => (isRecord(v) ? v : bad(m));
const str = (v: unknown, f: string, max?: number) => {
  if (typeof v !== "string" || !v.trim()) bad(`${f} required`);
  if (max !== undefined && v.length > max) bad(`${f} too long`);
  return v;
};
const optStr = (v: unknown) => (v === undefined ? null : str(v, "string"));
const bool = (v: unknown, f: string) =>
  v === undefined ? false : typeof v === "boolean" ? v : bad(`${f} not bool`);
const pubkey = (v: unknown, f = "pubkey") => {
  const s = str(v, f);
  return /^[a-f0-9]{64}$/.test(s) ? s : bad(`${f} must be 64-char hex`);
};
function readWebSub(v: unknown): st.WebPushSub {
  const s = rec(v, "subscription must be object");
  const k = rec(s.keys, "subscription.keys must be object");
  const endpoint = str(s.endpoint, "endpoint");
  try {
    parsePushEndpoint(endpoint);
  } catch {
    bad("Push endpoint must be public HTTPS on port 443", "invalid_endpoint");
  }
  const exp = s.expirationTime;
  if (exp != null && (typeof exp !== "number" || !Number.isFinite(exp)))
    bad("invalid expirationTime");
  const keys = { p256dh: str(k.p256dh, "p256dh"), auth: str(k.auth, "auth") };
  return { endpoint, expirationTime: exp ?? null, keys };
}
function readNativeSub(v: unknown): st.NativePushSub {
  const d = rec(v, "device must be object");
  const platform = str(d.platform, "platform");
  if (platform !== "android" && platform !== "expo") bad("invalid platform");
  const token = str(d.token, "token", 4096);
  if (platform === "expo" && !/^Expo(nent)?PushToken\[[^[\]\s]+\]$/.test(token))
    bad("invalid Expo push token");
  return { platform, token, dataOnly: bool(d.dataOnly, "dataOnly") };
}
function readProofs(v: unknown): OwnershipProofInput[] {
  if (!Array.isArray(v) || !v.length) bad("proofs required");
  return v.map((x) => {
    const r = rec(x, "proof must be object");
    return { pubkey: pubkey(r.pubkey, "proof.pubkey"), event: r.event };
  });
}
function readOwn(b: Record<string | number | symbol, unknown>) {
  if (!Array.isArray(b.recipientPubkeys)) bad("recipientPubkeys must be array");
  const pks = [...new Set(b.recipientPubkeys.map((p) => pubkey(p)))];
  if (!pks.length) bad("recipientPubkeys must not be empty");
  return { pks, proofs: readProofs(b.proofs) };
}

export function verifyOwnership(
  maxAge: number,
  loadCh: (n: string) => st.ChallengeRecord | null,
  action: st.ProofAction,
  pks: string[],
  proofs: OwnershipProofInput[],
  now: number,
) {
  const wanted = new Set(pks);
  const byPk = new Map<string, OwnershipProofInput>();
  for (const p of proofs) {
    if (!wanted.has(p.pubkey) || byPk.has(p.pubkey))
      fail(400, "invalid_proof", "Unexpected or duplicate proof");
    byPk.set(p.pubkey, p);
  }
  const nowSec = Math.floor(now / 1000);
  return pks.map((pk) => {
    const proof = byPk.get(pk);
    if (!proof) fail(400, "invalid_proof", `Missing proof for ${pk}`);
    const res = linkstr.verifyPushOwnershipProof(proof.event);
    if (res._tag === "Failure") {
      if (res.failure === "invalid-signature")
        fail(401, "invalid_proof", "Proof signature is invalid");
      if (res.failure === "invalid-pubkey")
        fail(
          401,
          "invalid_proof",
          "Proof pubkey tag does not match event pubkey",
        );
      fail(400, "invalid_proof", `Ownership proof error: ${res.failure}`);
    }
    const v = res.success;
    const stale = Math.abs(nowSec - v.event.created_at) > maxAge;
    if (v.event.pubkey !== pk || v.action !== action || stale)
      fail(401, "invalid_proof", "Proof verification failed");
    const ch = loadCh(v.challenge);
    const badCh =
      !ch ||
      ch.pubkey !== pk ||
      ch.action !== action ||
      ch.expiresAt <= now ||
      ch.usedAt !== null;
    if (badCh) fail(401, "invalid_proof", "Challenge invalid");
    return v.challenge;
  });
}

function respond(
  cfg: PushServiceConfig,
  req: Request | null,
  status: number,
  body: Record<string, unknown> | string | null,
) {
  const o = req?.headers.get("origin");
  const all = cfg.corsOrigins;
  const origin = all.includes("*")
    ? "*"
    : !req
      ? (all[0] ?? null)
      : o && all.includes(o)
        ? o
        : null;
  const text = typeof body === "string";
  const headers: Record<string, string> = {
    ...(origin ? { "Access-Control-Allow-Origin": origin } : {}),
    ...(origin && origin !== "*" ? { Vary: "Origin" } : {}),
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Content-Type": text
      ? "text/plain; charset=utf-8"
      : "application/json; charset=utf-8",
  };
  const payload = body === null ? null : text ? body : JSON.stringify(body);
  return new Response(payload, { status, headers });
}

export function errorResponse(
  cfg: PushServiceConfig,
  req: Request | null,
  err: unknown,
) {
  const known =
    err instanceof RequestError ||
    err instanceof st.StorageConflictError ||
    err instanceof st.StorageLimitError;
  if (known)
    return respond(cfg, req, err.status, {
      error: err.code,
      message: err.message,
    });
  console.error("[push] unhandled error", err);
  return respond(cfg, req, 500, {
    error: "internal_error",
    message: "Internal error",
  });
}

async function readJson(req: Request) {
  const cap = MAX_REQUEST_BODY_BYTES;
  if (Number(req.headers.get("content-length") ?? 0) > cap) {
    await req.body?.cancel();
    fail(413, "body_too_large", "Request body exceeds 64 KiB");
  }
  const text = await req.text();
  if (Buffer.byteLength(text) > cap)
    fail(413, "body_too_large", "Request body exceeds 64 KiB");
  try {
    const raw: unknown = JSON.parse(text);
    return rec(raw, "Body must be object");
  } catch (err) {
    if (err instanceof RequestError) throw err;
    fail(400, "invalid_json", "Invalid JSON");
  }
}

export function createHttpHandler(
  cfg: PushServiceConfig,
  storage: st.PushStorage,
  rateLimiter: ReturnType<typeof createRateLimiter>,
  fcmEnabled: boolean,
) {
  async function post(req: Request, path: string, ip: string, now: number) {
    const lim = (k: keyof typeof cfg.rates) =>
      rateLimiter.check(`${k}:${ip}`, cfg.rates[k][0], cfg.rates[k][1], now);
    const vrf = (a: st.ProofAction, pks: string[], ps: OwnershipProofInput[]) =>
      verifyOwnership(
        cfg.proofMaxAgeSeconds,
        storage.getChallenge,
        a,
        pks,
        ps,
        now,
      );
    const opts = (
      b: Record<string | number | symbol, unknown>,
    ): st.RegOpts => ({
      cleanupLegacy: bool(b.cleanupLegacySubscriptions, "cleanupLegacy"),
      installationId: optStr(b.installationId),
      maxPubkeys: cfg.maxPubkeys,
      maxSubs: cfg.maxSubs,
      nowMs: now,
    });
    if (path === "/auth/challenge") {
      lim("auth");
      const b = await readJson(req);
      const pk = pubkey(b.pubkey);
      const a = b.action ?? "subscribe";
      if (a !== "subscribe" && a !== "unsubscribe") bad("invalid action");
      const expiresAt = now + cfg.challengeTtlMs;
      const challenge = storage.createChallenge(pk, a, expiresAt, now);
      console.info(`[push] challenge issued action=${a}`);
      return { pubkey: pk, action: a, challenge, expiresAt };
    }
    if (path === "/subscribe" || path === "/native/subscribe") {
      lim("subscribe");
      const b = await readJson(req);
      const { pks, proofs } = readOwn(b);
      if (path === "/subscribe") {
        const sub = readWebSub(b.subscription);
        storage.registerWeb(sub, pks, vrf("subscribe", pks, proofs), opts(b));
        console.info(
          `[push] subscribe ep=${hashSecret(sub.endpoint)} pks=${pks.length}`,
        );
        return { ok: true, endpoint: sub.endpoint, recipientPubkeys: pks };
      }
      const dev = readNativeSub(b.device);
      const ns = vrf("subscribe", pks, proofs);
      if (dev.platform === "android" && !fcmEnabled)
        fail(503, "native_push_unavailable", "Native push not configured");
      storage.registerNative(dev, pks, ns, opts(b));
      console.info(
        `[push] native subscribe tok=${hashSecret(dev.token)} platform=${dev.platform}`,
      );
      return {
        ok: true,
        platform: dev.platform,
        recipientPubkeys: pks,
        token: dev.token,
      };
    }
    if (path === "/reminders") {
      lim("reminders");
      const b = await readJson(req);
      const pk = pubkey(b.pubkey);
      if (!Array.isArray(b.notifyAtSecs) || b.notifyAtSecs.length > 256)
        bad("invalid notifyAtSecs");
      const secs = new Set<number>();
      for (const x of b.notifyAtSecs) {
        if (typeof x !== "number" || !Number.isSafeInteger(x) || x <= 0)
          bad("invalid notifyAtSecs");
        secs.add(x);
      }
      const sorted = [...secs].sort((a, c) => a - c);
      const ns = vrf("subscribe", [pk], readProofs(b.proofs));
      storage.replaceReminders(pk, sorted, ns, cfg.maxReminders, now);
      return { ok: true, count: sorted.length };
    }
    if (path === "/unsubscribe" || path === "/native/unsubscribe") {
      lim("unsubscribe");
      const b = await readJson(req);
      const { pks, proofs } = readOwn(b);
      if (path === "/unsubscribe") {
        const ep = optStr(b.endpoint);
        const endpoint =
          b.subscription === undefined
            ? (ep ?? bad("endpoint required"))
            : readWebSub(b.subscription).endpoint;
        if (ep !== null && ep !== endpoint) bad("endpoint mismatch");
        const ns = vrf("unsubscribe", pks, proofs);
        return {
          ok: true,
          endpoint,
          ...storage.unregister("web", endpoint, pks, ns, now),
        };
      }
      const token = str(b.token, "token", 4096);
      const ns = vrf("unsubscribe", pks, proofs);
      return {
        ok: true,
        token,
        ...storage.unregister("native", token, pks, ns, now),
      };
    }
    return null;
  }

  return async (req: Request, server: Bun.Server<undefined>) => {
    const path = new URL(req.url).pathname;
    try {
      if (req.method === "OPTIONS") return respond(cfg, req, 204, null);
      if (req.method === "GET") {
        if (path === "/health") return respond(cfg, req, 200, { ok: true });
        if (path === "/")
          return respond(cfg, req, 200, `${cfg.buildCommitSha}\n`);
        if (path === "/vapid-public-key")
          return respond(cfg, req, 200, { vapidPublicKey: cfg.vapidPublicKey });
      }
      if (req.method === "POST") {
        const peer = server.requestIP(req)?.address;
        const ip = clientIp(
          peer,
          req.headers.get("x-forwarded-for"),
          cfg.trustedProxyIps,
        );
        const body = await post(req, path, ip, Date.now());
        if (body) return respond(cfg, req, 200, body);
      }
      return respond(cfg, req, 404, {
        error: "not_found",
        message: "Not found",
      });
    } catch (err) {
      return errorResponse(cfg, req, err);
    }
  };
}
