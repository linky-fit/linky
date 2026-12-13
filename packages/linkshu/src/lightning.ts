import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { bech32 } from "@scure/base";
import { Schema as S } from "effect";
import { decode } from "light-bolt11-decoder";
import {
  getLightningAddressRequestUrl,
  isLightningAddress,
  stripLightningPrefix,
} from "./lnurl/lightningAddress";

export interface LightningInvoicePreview {
  amountSat: number | null;
  description: string | null;
  expiresAtSec: number | null;
  invoice: string;
}
export interface PayableLightningInvoice extends LightningInvoicePreview {
  amountSat: number;
  expiresAtSec: number;
}
export type LnurlFallback = (url: string) => Promise<Response>;
export type LnurlAuthAction = "auth" | "link" | "login" | "register";
export interface LnurlAuthPreview {
  action: LnurlAuthAction;
  domain: string;
  k1: string;
  requestUrl: string;
}
export interface LnurlAuthSignature {
  publicKeyHex: string;
  signatureHex: string;
}
export type LnurlAuthSigner = (args: {
  challengeHex: string;
  domain: string;
}) => LnurlAuthSignature | Promise<LnurlAuthSignature>;
export type LnurlPaySuccessAction =
  | { message: string; tag: "message" }
  | { description: string | null; tag: "url"; url: string };
export interface LnurlPayInvoiceResult {
  lightningAddress: string | null;
  pr: string;
  successAction: LnurlPaySuccessAction | null;
}
export interface LnurlWithdrawPreview {
  amountSat: number;
  callback: string;
  description: string | null;
  k1: string;
  maxAmountSat: number;
  minAmountSat: number;
  target: string;
}
export interface LnurlPayPreview {
  callback: string;
  commentAllowed: number;
  description: string | null;
  lightningAddress: string | null;
  maxSendableMsat: number;
  maxSendableSat: number;
  metadataRaw: string | null;
  minSendableMsat: number;
  minSendableSat: number;
  target: string;
}
export class LnurlTagMismatchError extends Error {
  public readonly tag: string;
  public constructor(tag: string) {
    super(`Unexpected LNURL tag: ${tag || "unknown"}`);
    this.name = "LnurlTagMismatchError";
    this.tag = tag;
  }
}

const utf8 = new TextDecoder();
const PRE = /^(lnbcrt|lnbc|lntb)/i;
const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const UNIT: Record<string, bigint> = {
  "": 100_000_000_000n,
  m: 100_000_000n,
  u: 100_000n,
  n: 100n,
};
const MAX_MSAT = BigInt(Number.MAX_SAFE_INTEGER);
const RESERVES = [0, 1, 2, 3, 5, 8, 13, 21];
const parseMeta = (raw: string | null) => {
  if (!raw) return null;
  try {
    const arr: unknown = JSON.parse(raw);
    if (!Array.isArray(arr)) return null;
    let hasText = false;
    let description: string | null = null;
    let lightningAddress: string | null = null;
    for (const e of arr) {
      if (
        !Array.isArray(e) ||
        typeof e[0] !== "string" ||
        typeof e[1] !== "string"
      )
        continue;
      const [m, v] = [e[0].trim().toLowerCase(), e[1].trim()];
      if (m === "text/plain") {
        hasText = true;
        if (v && !description) description = v;
      } else if (
        m === "text/identifier" &&
        !lightningAddress &&
        isLightningAddress(v)
      )
        lightningAddress = v;
    }
    return hasText ? { description, lightningAddress } : null;
  } catch {
    return null;
  }
};
/** Extracts the `text/plain` entry when a Lightning description holds LUD-06 metadata JSON. */
export const formatLightningDescription = (d: string | null): string | null =>
  d?.trim().startsWith("[") ? (parseMeta(d.trim())?.description ?? d) : d;
export const parseBolt11AmountMsat = (inv: string): number | null => {
  const sep = inv.lastIndexOf("1");
  const hrp = sep > 0 ? inv.slice(0, sep).toLowerCase() : "";
  const part = PRE.test(hrp) ? hrp.replace(PRE, "") : "";
  if (!part) return null;
  const u = part.slice(-1);
  const hasU = /[munp]/.test(u);
  const dig = hasU ? part.slice(0, -1) : part;
  if (!/^\d+$/.test(dig)) return null;
  const msat =
    u === "p"
      ? dig.endsWith("0") && dig.length > 1
        ? BigInt(dig.slice(0, -1))
        : 0n
      : BigInt(dig) * (UNIT[hasU ? u : ""] ?? 0n);
  return msat > 0n && msat <= MAX_MSAT ? Number(msat) : null;
};
const wordNum = (ws: readonly number[]): number | null => {
  let v = 0;
  for (const w of ws) {
    if (!Number.isInteger(w) || w < 0 || w > 31) return null;
    v = v * 32 + w;
    if (!Number.isSafeInteger(v)) return null;
  }
  return v;
};
const readBolt11 = (inv: string) => {
  const ws = bech32.decodeUnsafe(inv.toLowerCase(), 5_000)?.words;
  if (!ws || ws.length < 7) return null;
  const tags: Array<[number, number[]]> = [];
  if (ws.length > 104) {
    const body = ws.slice(7, -104);
    for (let i = 0; i + 3 <= body.length; ) {
      const t = body[i];
      const l = wordNum(body.slice(i + 1, i + 3));
      if (t === undefined || l === null || i + 3 + l > body.length) break;
      tags.push([t, body.slice(i + 3, i + 3 + l)]);
      i += 3 + l;
    }
  }
  return { ts: wordNum(ws.slice(0, 7)), tags };
};
export const getLightningInvoicePreview = (
  raw: string,
): LightningInvoicePreview | null => {
  const invoice = raw.trim();
  if (!PRE.test(invoice)) return null;
  const msat = parseBolt11AmountMsat(invoice);
  const p: LightningInvoicePreview = {
    invoice,
    amountSat: msat === null ? null : Math.ceil(msat / 1000),
    description: null,
    expiresAtSec: null,
  };
  const b = readBolt11(invoice);
  if (!b) return p;
  let exp: number | null = null;
  try {
    for (const [t, data] of b.tags)
      if (t === CHARSET.indexOf("d") && !p.description)
        p.description =
          formatLightningDescription(
            utf8.decode(bech32.fromWords(data)).trim(),
          ) || null;
      else if (t === CHARSET.indexOf("x") && !exp) {
        const e = wordNum(data);
        if (e !== null && e > 0) exp = e;
      }
  } catch {
    return p;
  }
  if (b.ts !== null && b.ts > 0) p.expiresAtSec = b.ts + (exp ?? 3600);
  return p;
};
export const getLightningInvoiceDescriptionHashHex = (
  raw: string,
): string | null => {
  const inv = raw.trim();
  const b = PRE.test(inv) ? readBolt11(inv) : null;
  if (!b) return null;
  try {
    for (const [t, data] of b.tags)
      if (t === CHARSET.indexOf("h") && data.length === 52) {
        const bs = bech32.fromWords(data);
        if (bs.length === 32) return bytesToHex(bs);
      }
  } catch {
    // Malformed tag bytes.
  }
  return null;
};
/** Decodes BOLT11 with checksum validation and requires a positive fixed amount. */
export const getPayableLightningInvoice = (
  raw: string,
): PayableLightningInvoice | null => {
  const invoice = raw.trim();
  if (invoice.length > 5_000) return null;
  try {
    const { sections } = decode(invoice);
    const msat = Number(sections.find((s) => s.name === "amount")?.value);
    const ts = sections.find((s) => s.name === "timestamp")?.value;
    const hash = sections.find((s) => s.name === "payment_hash")?.value;
    const sig = sections.find((s) => s.name === "signature")?.value;
    const exp =
      ts !== undefined
        ? ts + (sections.find((s) => s.name === "expiry")?.value ?? 3600)
        : 0;
    if (
      !Number.isSafeInteger(msat) ||
      msat <= 0 ||
      ts === undefined ||
      !Number.isSafeInteger(ts) ||
      !Number.isSafeInteger(exp) ||
      exp <= ts ||
      !hash ||
      !/^[a-f0-9]{64}$/i.test(hash) ||
      !sig ||
      !/^[a-f0-9]{128}0[0-3]$/i.test(sig)
    )
      return null;
    return {
      invoice,
      amountSat: Math.ceil(msat / 1000),
      expiresAtSec: exp,
      description: formatLightningDescription(
        sections.find((s) => s.name === "description")?.value ?? null,
      ),
    };
  } catch {
    return null;
  }
};
const posInt = (v: string | undefined) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
};
export const getPaymentAmountShortage = (msg: string): number | null => {
  const s = msg.trim();
  const m1 = s.match(/provided:\s*(\d+)\s*,\s*needed:\s*(\d+)/i);
  const m2 = s.match(/need\s*(\d+)\s*,\s*have\s*(\d+)/i);
  const diff = (a?: string, b?: string) => {
    const [x, y] = [posInt(a), posInt(b)];
    return x !== null && y !== null && x > y ? x - y : null;
  };
  return (
    (m1 && diff(m1[2], m1[1])) ||
    (m2 && diff(m2[1], m2[2])) ||
    posInt(s.match(/fee\s*:\s*(\d+)/i)?.[1])
  );
};
export const buildPaymentAmountAttempts = (
  reqSat: number,
  availSat: number,
): number[] => {
  const r = Math.trunc(reqSat);
  return !Number.isFinite(r) || r <= 0
    ? []
    : r !== Math.trunc(availSat)
      ? [r]
      : RESERVES.map((x) => r - x).filter((c) => c > 0);
};
export const isRetryablePaymentAmountFailure = (msg: string) =>
  /insufficient funds|not enough (funds|balance|inputs provided for melt)|amount out of lnurl range/i.test(
    msg,
  );
export const buildPaymentFailureAmountAttempts = (
  reqSat: number,
  msg: string,
): number[] => {
  const r = Math.trunc(reqSat);
  if (!Number.isFinite(r) || r <= 1 || !isRetryablePaymentAmountFailure(msg))
    return [];
  const sh = getPaymentAmountShortage(msg);
  return [
    ...new Set(
      [
        ...(sh !== null ? [r - sh, r - sh - 1] : []),
        ...RESERVES.slice(1).map((x) => r - x),
      ]
        .map(Math.trunc)
        .filter((c) => Number.isFinite(c) && c > 0 && c < r),
    ),
  ];
};

class InsecureUrlError extends Error {
  constructor() {
    super("LNURL URLs must use HTTPS");
  }
}
const AUTH_ACTIONS: ReadonlyArray<LnurlAuthAction> = [
  "auth",
  "link",
  "login",
  "register",
];
const [oStr, oNum] = [S.optional(S.String), S.optional(S.Number)];
const stF = { reason: oStr, status: oStr };
const isStatus = S.is(S.Struct(stF));
const isPayReq = S.is(
  S.Struct({
    ...stF,
    callback: oStr,
    commentAllowed: oNum,
    maxSendable: oNum,
    metadata: oStr,
    minSendable: oNum,
    tag: oStr,
  }),
);
const isInvRes = S.is(
  S.Struct({
    ...stF,
    paymentRequest: oStr,
    pr: oStr,
    successAction: S.optional(S.Unknown),
  }),
);
const isWReq = S.is(
  S.Struct({
    ...stF,
    callback: oStr,
    defaultDescription: oStr,
    k1: oStr,
    maxWithdrawable: oNum,
    minWithdrawable: oNum,
    tag: oStr,
  }),
);
const asStr = (v: unknown) =>
  typeof v === "string" && v.trim() ? v.trim() : null;
const tryUrl = (v: string) => {
  try {
    return new URL(v);
  } catch {
    return null;
  }
};
const isHttps = (v: string) => tryUrl(v)?.protocol === "https:";
const reqHttps = (u: string) => {
  if (!isHttps(u)) throw new InsecureUrlError();
};
const isErr = (s?: string) => String(s ?? "").toUpperCase() === "ERROR";
const assertOk = <
  T extends {
    readonly status?: string | undefined;
    readonly reason?: string | undefined;
  },
>(
  j: unknown,
  guard: (v: unknown) => v is T,
  invMsg: string,
  errMsg: string,
): T => {
  if (!guard(j)) throw new Error(invMsg);
  if (isErr(j.status)) throw new Error(asStr(j.reason) ?? errMsg);
  return j;
};
// Collapse consecutive path slashes (e.g. `https://lnbits.cz/lnurlp//id`) that 404 on some servers.
const normHttps = (v: string) => {
  const u = tryUrl(v);
  if (u?.protocol !== "https:") return v;
  u.pathname = u.pathname.replace(/\/{2,}/g, "/");
  return u.toString();
};
const decodeBech32Url = (v: string) => {
  const n = stripLightningPrefix(v);
  if (!/^lnurl1/i.test(n)) return null;
  try {
    const d = bech32.decodeUnsafe(n.toLowerCase(), 2048);
    if (!d) return null;
    const t = utf8.decode(Uint8Array.from(bech32.fromWords(d.words))).trim();
    return isHttps(t) ? normHttps(t) : null;
  } catch {
    return null;
  }
};
const toHttps = (v: string) => {
  const n = stripLightningPrefix(v);
  return isHttps(n) ? n : null;
};
const readJson = async (res: Response) => {
  if (res.ok) {
    const body: unknown = await res.json();
    return body;
  }
  const body: unknown = await res.json().catch(() => null);
  throw new Error(
    (isStatus(body) && isErr(body.status) ? asStr(body.reason) : null) ??
      `HTTP ${res.status}`,
  );
};
const fetchDirect = async (url: string) => {
  let req = url;
  for (let r = 0; ; r += 1) {
    reqHttps(req);
    const res = await fetch(req, {
      headers: { Accept: "application/json" },
      redirect: "manual",
    });
    if (![301, 302, 303, 307, 308].includes(res.status)) return readJson(res);
    const loc = res.headers.get("Location");
    await res.body?.cancel();
    if (!loc || r === 3)
      throw new Error("Invalid or excessive LNURL redirects");
    req = new URL(loc, req).toString();
  }
};
const fetchJson = async (url: string, fb?: LnurlFallback) => {
  reqHttps(url);
  try {
    return await fetchDirect(url);
  } catch (err) {
    if (!fb || err instanceof InsecureUrlError) throw err;
    return readJson(await fb(url));
  }
};
const schemeUrl = (v: string, scheme: "lnurlp" | "lnurlw" | "keyauth") => {
  const n = stripLightningPrefix(v);
  const re = new RegExp(`^${scheme}:\\/\\/`, "i");
  if (!re.test(n)) return null;
  const raw = n.replace(re, "").trim();
  if (scheme === "lnurlp" && isLightningAddress(raw))
    return getLightningAddressRequestUrl(raw);
  const url = `https://${raw}`;
  return isHttps(url) ? normHttps(url) : null;
};
const resolveUrl = (v: string, w = false): string | null => {
  const n = stripLightningPrefix(v);
  return isLightningAddress(n)
    ? getLightningAddressRequestUrl(n)
    : (decodeBech32Url(n) ??
        schemeUrl(n, "lnurlp") ??
        (w ? schemeUrl(n, "lnurlw") : null) ??
        toHttps(n));
};
export const isLnurlPayTarget = (v: string) => resolveUrl(v) !== null;
export const resolveLnurlPayRequestUrl = (v: string): string => {
  const u = resolveUrl(v);
  if (u) return u;
  throw new Error("Invalid LNURL or lightning address");
};
export const getLnurlPayDisplayText = (v: string): string => {
  const n = stripLightningPrefix(v);
  if (isLightningAddress(n)) return n;
  const req = resolveUrl(n);
  const u = req ? tryUrl(req) : null;
  return u ? `${u.host}${u.pathname === "/" ? "" : u.pathname}` : (req ?? n);
};
export const inferLightningAddressFromLnurlTarget = (
  v: string,
): string | null => {
  const n = stripLightningPrefix(v);
  if (isLightningAddress(n)) return n;
  const u = tryUrl(resolveUrl(n) ?? "");
  if (!u) return null;
  try {
    const segs = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    return segs.length >= 3 &&
      segs[0] === ".well-known" &&
      segs[1]?.toLowerCase() === "lnurlp"
      ? `${segs[2]}@${u.host}`
      : null;
  } catch {
    return null;
  }
};
const parseSuccessAction = (v: unknown): LnurlPaySuccessAction | null => {
  if (typeof v !== "object" || v === null) return null;
  const tag = String(Reflect.get(v, "tag") ?? "")
    .trim()
    .toLowerCase();
  if (tag === "message") {
    const message = asStr(Reflect.get(v, "message"));
    return message ? { tag: "message", message } : null;
  }
  if (tag !== "url") return null;
  const url = asStr(Reflect.get(v, "url"));
  const proto = url ? tryUrl(url)?.protocol : null;
  return url && (proto === "https:" || proto === "http:")
    ? { tag: "url", url, description: asStr(Reflect.get(v, "description")) }
    : null;
};
export const fetchLnurlPayPreview = async (
  target: string,
  fb?: LnurlFallback,
): Promise<LnurlPayPreview> => {
  const reqUrl = resolveLnurlPayRequestUrl(target);
  const r = assertOk(
    await fetchJson(reqUrl, fb),
    isPayReq,
    "Invalid LNURL pay response",
    "LNURL error",
  );
  const [tag, callback] = [String(r.tag ?? "").trim(), asStr(r.callback)];
  const [minMsat, maxMsat] = [Number(r.minSendable), Number(r.maxSendable)];
  const ok = Number.isFinite(minMsat) && Number.isFinite(maxMsat);
  if (!(callback && ok) && tag.toLowerCase() !== "payrequest")
    throw new LnurlTagMismatchError(tag);
  if (!callback) throw new Error("LNURL callback missing");
  reqHttps(callback);
  if (!ok || minMsat <= 0 || maxMsat < minMsat)
    throw new Error("Invalid LNURL min/max");
  const minSat = Math.max(1, Math.ceil(minMsat / 1000));
  const metadataRaw = asStr(r.metadata);
  const meta = parseMeta(metadataRaw);
  if (!meta) throw new Error("LNURL metadata missing text/plain entry");
  const c = Number(r.commentAllowed ?? 0);
  return {
    callback,
    commentAllowed: Number.isFinite(c) && c > 0 ? Math.floor(c) : 0,
    description: meta.description,
    lightningAddress: meta.lightningAddress,
    maxSendableMsat: maxMsat,
    maxSendableSat: Math.max(minSat, Math.floor(maxMsat / 1000)),
    metadataRaw,
    minSendableMsat: minMsat,
    minSendableSat: minSat,
    target: getLnurlPayDisplayText(reqUrl),
  };
};
const requestInvoice = async (
  req: LnurlPayPreview,
  amountSat: number,
  comment?: string,
  fb?: LnurlFallback,
): Promise<LnurlPayInvoiceResult> => {
  let msat = Math.round(amountSat * 1000);
  if (
    req.minSendableMsat === req.maxSendableMsat &&
    Math.abs(req.minSendableMsat - msat) / msat <= 0.02
  )
    msat = req.minSendableMsat;
  if (msat < req.minSendableMsat || msat > req.maxSendableMsat)
    throw new Error("Amount out of LNURL range");
  const cb = new URL(req.callback);
  cb.searchParams.set("amount", String(msat));
  const rawC = String(comment ?? "").trim();
  const adv = req.commentAllowed > 0;
  const cUrl = rawC
    ? (() => {
        const u = new URL(cb);
        u.searchParams.set(
          "comment",
          rawC.slice(0, adv ? req.commentAllowed : 140),
        );
        return u.toString();
      })()
    : null;
  const getInv = async (u: string) => {
    const j = await fetchJson(u, fb);
    if (!isInvRes(j)) throw new Error("Invalid LNURL invoice response");
    return j;
  };
  let inv = cUrl
    ? adv
      ? await getInv(cUrl)
      : await getInv(cUrl).catch(() => null)
    : null;
  if (!inv || (!adv && isErr(inv.status))) inv = await getInv(cb.toString());
  if (isErr(inv.status))
    throw new Error(asStr(inv.reason) ?? "LNURL invoice error");
  const pr = asStr(inv.pr) ?? asStr(inv.paymentRequest);
  if (!pr) throw new Error("Invoice missing");
  if (req.metadataRaw) {
    const h = getLightningInvoiceDescriptionHashHex(pr);
    const exp = bytesToHex(sha256(new TextEncoder().encode(req.metadataRaw)));
    if (h && h !== exp) throw new Error("LNURL invoice metadata hash mismatch");
  }
  const invMsat = parseBolt11AmountMsat(pr);
  if (invMsat === null) throw new Error("LNURL invoice missing amount");
  if (invMsat !== msat)
    throw new Error(
      `LNURL invoice amount mismatch (expected ${msat} msat, got ${invMsat})`,
    );
  return {
    lightningAddress: req.lightningAddress,
    pr,
    successAction: parseSuccessAction(inv.successAction),
  };
};
export const fetchLnurlInvoiceForTarget = async (
  target: string,
  amountSat: number,
  comment?: string,
  fb?: LnurlFallback,
  preview?: LnurlPayPreview,
): Promise<LnurlPayInvoiceResult> => {
  if (!Number.isFinite(amountSat) || amountSat <= 0)
    throw new Error("Invalid amount");
  if (
    preview?.target ===
    getLnurlPayDisplayText(resolveLnurlPayRequestUrl(target))
  ) {
    const inv = await requestInvoice(preview, amountSat, comment, fb).catch(
      () => null,
    );
    if (inv) return inv;
  }
  return requestInvoice(
    await fetchLnurlPayPreview(target, fb),
    amountSat,
    comment,
    fb,
  );
};
export const isLnurlWithdrawTarget = (v: string) =>
  resolveUrl(v, true) !== null;
export const fetchLnurlWithdrawPreview = async (
  target: string,
  fb?: LnurlFallback,
): Promise<LnurlWithdrawPreview> => {
  const reqUrl = resolveUrl(target, true);
  if (!reqUrl) throw new Error("Invalid LNURL withdraw target");
  const w = assertOk(
    await fetchJson(reqUrl, fb),
    isWReq,
    "Invalid LNURL withdraw response",
    "LNURL error",
  );
  const [tag, callback, k1] = [
    String(w.tag ?? "").trim(),
    asStr(w.callback),
    asStr(w.k1),
  ];
  const [minW, maxW] = [Number(w.minWithdrawable), Number(w.maxWithdrawable)];
  const ok = Number.isFinite(minW) && Number.isFinite(maxW);
  if (!(callback && k1 && ok) && tag.toLowerCase() !== "withdrawrequest")
    throw new LnurlTagMismatchError(tag);
  if (!callback) throw new Error("LNURL withdraw callback missing");
  reqHttps(callback);
  if (!k1) throw new Error("LNURL withdraw k1 missing");
  if (!ok) throw new Error("LNURL withdraw min/max missing");
  const [minAmountSat, maxAmountSat] = [
    Math.floor(minW / 1000),
    Math.floor(maxW / 1000),
  ];
  if (minAmountSat <= 0 || maxAmountSat < minAmountSat)
    throw new Error("Invalid LNURL withdraw amount");
  return {
    amountSat: maxAmountSat,
    callback,
    description: asStr(w.defaultDescription),
    k1,
    maxAmountSat,
    minAmountSat,
    target: getLnurlPayDisplayText(reqUrl),
  };
};
export const redeemLnurlWithdraw = async (
  args: { callback: string; invoice: string; k1: string },
  fb?: LnurlFallback,
): Promise<void> => {
  const u = new URL(args.callback);
  u.searchParams.set("k1", args.k1);
  u.searchParams.set("pr", args.invoice);
  assertOk(
    await fetchJson(u.toString(), fb),
    isStatus,
    "Invalid LNURL withdraw callback response",
    "LNURL withdraw failed",
  );
};
export const parseLnurlAuthTarget = (v: string): LnurlAuthPreview | null => {
  const requestUrl =
    decodeBech32Url(v) ?? schemeUrl(v, "keyauth") ?? toHttps(v);
  const u = requestUrl ? tryUrl(requestUrl) : null;
  if (
    !requestUrl ||
    !u ||
    u.searchParams.get("tag")?.trim().toLowerCase() !== "login"
  )
    return null;
  const k1 = u.searchParams.get("k1")?.trim() ?? "";
  if (!/^[0-9a-f]{64}$/i.test(k1)) return null;
  const raw = u.searchParams.get("action")?.trim().toLowerCase() ?? "";
  return {
    action: AUTH_ACTIONS.find((a) => a === raw) ?? "login",
    domain: u.hostname.toLowerCase(),
    k1: k1.toLowerCase(),
    requestUrl,
  };
};
export const isLnurlAuthTarget = (v: string) =>
  parseLnurlAuthTarget(v) !== null;
// Callback consumes k1, so try fallback first (reads non-CORS responses) and direct only if fallback throws.
export const submitLnurlAuth = async (
  { preview: p, sign }: { preview: LnurlAuthPreview; sign: LnurlAuthSigner },
  fb?: LnurlFallback,
): Promise<void> => {
  reqHttps(p.requestUrl);
  const { publicKeyHex, signatureHex } = await sign({
    challengeHex: p.k1,
    domain: p.domain,
  });
  const cb = new URL(p.requestUrl);
  cb.searchParams.set("sig", signatureHex);
  cb.searchParams.set("key", publicKeyHex);
  const url = cb.toString();
  const res = fb ? await fb(url).catch(() => null) : null;
  const st = assertOk(
    res ? await readJson(res) : await fetchDirect(url),
    isStatus,
    "Invalid LNURL-auth callback response",
    "LNURL-auth error",
  );
  if (String(st.status ?? "").toUpperCase() !== "OK")
    throw new Error("LNURL-auth was not confirmed");
};
