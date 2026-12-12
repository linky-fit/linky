import {
  isNonce,
  normalizeAudience,
} from "../../../packages/linkauth/src/index.js";
import { createHmac, timingSafeEqual } from "node:crypto";
import { hexToBytes } from "nostr-tools/utils";
import recommendedRelays from "../public/recommended-relays.json" with { type: "json" };
import * as N from "./_npubcash.js";

const NONCE_COOKIE = "linky_demo_auth_nonce";
export const NONCE_TTL_SECONDS = 300;
const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/u;
export interface DemoAuthRequest extends N.ApiRequest {
  body?: unknown;
}

export const nonceCookie = (audience: string, value: string, maxAge: number) =>
  `${NONCE_COOKIE}=${value}; Path=/api/demo-auth; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${audience.startsWith("https:") ? "; Secure" : ""}`;

const cookieMac = (secretKey: Uint8Array, nonce: string) =>
  createHmac(
    "sha256",
    createHmac("sha256", secretKey)
      .update("linky-demo-auth-nonce-cookie")
      .digest(),
  )
    .update(nonce)
    .digest();

export const signedNonce = (secretKey: Uint8Array, nonce: string) =>
  `${nonce}.${cookieMac(secretKey, nonce).toString("hex")}`;

export const readNonceCookie = (
  req: N.ApiRequest,
  secretKey: Uint8Array,
): string | null => {
  for (const pair of (N.getFirstQueryValue(req.headers?.cookie) ?? "").split(
    ";",
  )) {
    const [name, ...rest] = pair.trim().split("=");
    const [nonce = "", mac = ""] = rest.join("=").split(".");
    if (
      name === NONCE_COOKIE &&
      isNonce(nonce) &&
      /^[0-9a-f]{64}$/u.test(mac) &&
      timingSafeEqual(Buffer.from(mac, "hex"), cookieMac(secretKey, nonce))
    )
      return nonce;
  }
  return null;
};

const isAcceptableRelay = (audience: string, value: string) => {
  const u = URL.parse(value);
  return Boolean(
    u &&
    (u.protocol === "wss:" ||
      (u.protocol === "ws:" && audience.startsWith("http:"))) &&
    !u.username &&
    !u.password &&
    !u.hash,
  );
};

export const demoCallback = (audience: string) => `${audience}/demo/auth/`;

export const finishAuth = (
  res: N.ApiResponse,
  audience: string,
  result: { ok: true; pubkey: string } | { ok: false; reason: string },
) => {
  res.setHeader("Set-Cookie", nonceCookie(audience, "", 0));
  if (!result.ok) {
    console.warn("demo login rejected", result.reason);
    return res.status(401).json({ error: "login-failed" });
  }
  res.status(200).json({ pubkey: result.pubkey });
};

export const requireDemoContext = (
  method: "GET" | "POST",
  req: N.ApiRequest,
  res: N.ApiResponse,
  needRelays = false,
): { audience: string; secretKey: Uint8Array; relays: string[] } | null => {
  N.setJsonProxyHeaders(res);
  const fail = (status: number, error: string) => (
    res.status(status).json({ error }),
    null
  );
  if (req.method !== method) {
    res.setHeader("Allow", method);
    return fail(405, "Method not allowed");
  }
  const host = N.getFirstQueryValue(req.headers?.host) ?? "";
  const preview =
    process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : undefined;
  const audience = normalizeAudience(
    process.env.LINKY_DEMO_AUTH_AUDIENCE ||
      preview ||
      (LOOPBACK_HOST.test(host) ? `http://${host}` : "https://linky.fit"),
  );
  if (audience === null) return fail(500, "Demo audience is misconfigured");
  const hex = process.env.LINKY_DEMO_AUTH_SECRET_KEY ?? "";
  if (!/^[0-9a-f]{64}$/u.test(hex))
    return fail(503, "Demo is not configured: set LINKY_DEMO_AUTH_SECRET_KEY");
  const configured = (process.env.LINKY_DEMO_AUTH_RELAYS ?? "")
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  const relays = (configured.length ? configured : recommendedRelays.nostr)
    .filter((u) => isAcceptableRelay(audience, u))
    .slice(0, 5);
  if (needRelays && !relays.length)
    return fail(
      503,
      "Demo is not configured: LINKY_DEMO_AUTH_RELAYS has no usable relay",
    );
  return { audience, secretKey: hexToBytes(hex), relays };
};
