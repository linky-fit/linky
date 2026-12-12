import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { bech32 } from "@scure/base";
import { Schema } from "effect";
import {
  getLightningInvoiceDescriptionHashHex,
  parseBolt11AmountMsat,
  parseLnurlPayMetadata,
} from "../invoice";
import {
  getLightningAddressRequestUrl,
  isLightningAddress,
  stripLightningPrefix,
} from "./lightningAddress";

export { isLightningAddress } from "./lightningAddress";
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
class InsecureLnurlUrlError extends Error {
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
const optStr = Schema.optional(Schema.String);
const optNum = Schema.optional(Schema.Number);
const statusFields = { reason: optStr, status: optStr };
const isStatus = Schema.is(Schema.Struct(statusFields));
const isPayReq = Schema.is(
  Schema.Struct({
    ...statusFields,
    callback: optStr,
    commentAllowed: optNum,
    maxSendable: optNum,
    metadata: optStr,
    minSendable: optNum,
    tag: optStr,
  }),
);
const isInvoiceRes = Schema.is(
  Schema.Struct({
    ...statusFields,
    paymentRequest: optStr,
    pr: optStr,
    successAction: Schema.optional(Schema.Unknown),
  }),
);
const isWithdrawReq = Schema.is(
  Schema.Struct({
    ...statusFields,
    callback: optStr,
    defaultDescription: optStr,
    k1: optStr,
    maxWithdrawable: optNum,
    minWithdrawable: optNum,
    tag: optStr,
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
const requireHttps = (url: string) => {
  if (!isHttps(url)) throw new InsecureLnurlUrlError();
};
const isErr = (s: string | undefined) =>
  String(s ?? "").toUpperCase() === "ERROR";
const assertOk = <
  T extends {
    readonly status?: string | undefined;
    readonly reason?: string | undefined;
  },
>(
  json: unknown,
  guard: (v: unknown) => v is T,
  invalidMsg: string,
  errFallback: string,
): T => {
  if (!guard(json)) throw new Error(invalidMsg);
  if (isErr(json.status)) throw new Error(asStr(json.reason) ?? errFallback);
  return json;
};
// Collapse consecutive path slashes (e.g. `https://lnbits.cz/lnurlp//id`) that 404 on some servers.
const normalizeHttps = (value: string): string => {
  const url = tryUrl(value);
  if (url?.protocol !== "https:") return value;
  url.pathname = url.pathname.replace(/\/{2,}/g, "/");
  return url.toString();
};
const decodeBech32Url = (value: string): string | null => {
  const norm = stripLightningPrefix(value);
  if (!/^lnurl1/i.test(norm)) return null;
  try {
    const d = bech32.decodeUnsafe(norm.toLowerCase(), 2048);
    if (!d) return null;
    const text = new TextDecoder()
      .decode(Uint8Array.from(bech32.fromWords(d.words)))
      .trim();
    return isHttps(text) ? normalizeHttps(text) : null;
  } catch {
    return null;
  }
};
const toHttpsUrl = (v: string) => {
  const norm = stripLightningPrefix(v);
  return isHttps(norm) ? norm : null;
};
const readJsonResponse = async (res: Response) => {
  if (res.ok) {
    const body: unknown = await res.json();
    return body;
  }
  const body: unknown = await res.json().catch(() => null);
  const reason =
    isStatus(body) && isErr(body.status) ? asStr(body.reason) : null;
  throw new Error(reason ?? `HTTP ${res.status}`);
};
const fetchJsonDirect = async (url: string) => {
  let req = url;
  for (let redirects = 0; ; redirects += 1) {
    requireHttps(req);
    const res = await fetch(req, {
      headers: { Accept: "application/json" },
      redirect: "manual",
    });
    if (![301, 302, 303, 307, 308].includes(res.status))
      return readJsonResponse(res);
    const loc = res.headers.get("Location");
    await res.body?.cancel();
    if (!loc || redirects === 3)
      throw new Error("Invalid or excessive LNURL redirects");
    req = new URL(loc, req).toString();
  }
};
export const fetchLnurlJson = async (url: string, fallback?: LnurlFallback) => {
  requireHttps(url);
  try {
    return await fetchJsonDirect(url);
  } catch (err) {
    if (!fallback || err instanceof InsecureLnurlUrlError) throw err;
    return readJsonResponse(await fallback(url));
  }
};
const schemeUrl = (v: string, scheme: "lnurlp" | "lnurlw" | "keyauth") => {
  const norm = stripLightningPrefix(v);
  const re = new RegExp(`^${scheme}:\\/\\/`, "i");
  if (!re.test(norm)) return null;
  const raw = norm.replace(re, "").trim();
  if (scheme === "lnurlp" && isLightningAddress(raw))
    return getLightningAddressRequestUrl(raw);
  const url = `https://${raw}`;
  return isHttps(url) ? normalizeHttps(url) : null;
};
const resolveTargetUrl = (v: string, allowWithdraw = false): string | null => {
  const norm = stripLightningPrefix(v);
  return isLightningAddress(norm)
    ? getLightningAddressRequestUrl(norm)
    : (decodeBech32Url(norm) ??
        schemeUrl(norm, "lnurlp") ??
        (allowWithdraw ? schemeUrl(norm, "lnurlw") : null) ??
        toHttpsUrl(norm));
};
export const isLnurlPayTarget = (v: string) => resolveTargetUrl(v) !== null;
export const resolveLnurlPayRequestUrl = (v: string): string => {
  const url = resolveTargetUrl(v);
  if (url) return url;
  throw new Error("Invalid LNURL or lightning address");
};
export const getLnurlPayDisplayText = (v: string): string => {
  const norm = stripLightningPrefix(v);
  if (isLightningAddress(norm)) return norm;
  const req = resolveTargetUrl(norm);
  const u = req ? tryUrl(req) : null;
  return u ? `${u.host}${u.pathname === "/" ? "" : u.pathname}` : (req ?? norm);
};
export const inferLightningAddressFromLnurlTarget = (
  v: string,
): string | null => {
  const norm = stripLightningPrefix(v);
  if (isLightningAddress(norm)) return norm;
  const req = resolveTargetUrl(norm);
  const u = req ? tryUrl(req) : null;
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
  fallback?: LnurlFallback,
): Promise<LnurlPayPreview> => {
  const reqUrl = resolveLnurlPayRequestUrl(target);
  const r = assertOk(
    await fetchLnurlJson(reqUrl, fallback),
    isPayReq,
    "Invalid LNURL pay response",
    "LNURL error",
  );
  const tag = String(r.tag ?? "").trim();
  const [minMsat, maxMsat] = [Number(r.minSendable), Number(r.maxSendable)];
  const callback = asStr(r.callback);
  const finite = Number.isFinite(minMsat) && Number.isFinite(maxMsat);
  if (!(callback && finite) && tag.toLowerCase() !== "payrequest")
    throw new LnurlTagMismatchError(tag);
  if (!callback) throw new Error("LNURL callback missing");
  requireHttps(callback);
  if (!finite || minMsat <= 0 || maxMsat < minMsat)
    throw new Error("Invalid LNURL min/max");
  const minSat = Math.max(1, Math.ceil(minMsat / 1000));
  const metadataRaw = asStr(r.metadata);
  const meta = parseLnurlPayMetadata(metadataRaw);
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
const requestLnurlInvoice = async (
  req: LnurlPayPreview,
  amountSat: number,
  comment: string | undefined,
  fallback: LnurlFallback | undefined,
): Promise<LnurlPayInvoiceResult> => {
  let amountMsat = Math.round(amountSat * 1000);
  if (
    req.minSendableMsat === req.maxSendableMsat &&
    Math.abs(req.minSendableMsat - amountMsat) / amountMsat <= 0.02
  )
    amountMsat = req.minSendableMsat;
  if (amountMsat < req.minSendableMsat || amountMsat > req.maxSendableMsat)
    throw new Error("Amount out of LNURL range");
  const cb = new URL(req.callback);
  cb.searchParams.set("amount", String(amountMsat));
  const rawComment = String(comment ?? "").trim();
  const advertises = req.commentAllowed > 0;
  let commentUrl: string | null = null;
  if (rawComment) {
    const u = new URL(cb.toString());
    u.searchParams.set(
      "comment",
      rawComment.slice(0, advertises ? req.commentAllowed : 140),
    );
    commentUrl = u.toString();
  }
  const fetchInv = async (u: string) => {
    const j = await fetchLnurlJson(u, fallback);
    if (!isInvoiceRes(j)) throw new Error("Invalid LNURL invoice response");
    return j;
  };
  let inv =
    commentUrl && advertises
      ? await fetchInv(commentUrl)
      : commentUrl
        ? await fetchInv(commentUrl).catch(() => null)
        : null;
  if (!inv || (!advertises && isErr(inv.status)))
    inv = await fetchInv(cb.toString());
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
  if (invMsat !== amountMsat)
    throw new Error(
      `LNURL invoice amount mismatch (expected ${amountMsat} msat, got ${invMsat})`,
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
  fallback?: LnurlFallback,
  preview?: LnurlPayPreview,
): Promise<LnurlPayInvoiceResult> => {
  if (!Number.isFinite(amountSat) || amountSat <= 0)
    throw new Error("Invalid amount");
  if (
    preview?.target ===
    getLnurlPayDisplayText(resolveLnurlPayRequestUrl(target))
  ) {
    const inv = await requestLnurlInvoice(
      preview,
      amountSat,
      comment,
      fallback,
    ).catch(() => null);
    if (inv) return inv;
  }
  return requestLnurlInvoice(
    await fetchLnurlPayPreview(target, fallback),
    amountSat,
    comment,
    fallback,
  );
};
export const isLnurlWithdrawTarget = (v: string) =>
  resolveTargetUrl(v, true) !== null;
export const fetchLnurlWithdrawPreview = async (
  target: string,
  fallback?: LnurlFallback,
): Promise<LnurlWithdrawPreview> => {
  const reqUrl = resolveTargetUrl(target, true);
  if (!reqUrl) throw new Error("Invalid LNURL withdraw target");
  const w = assertOk(
    await fetchLnurlJson(reqUrl, fallback),
    isWithdrawReq,
    "Invalid LNURL withdraw response",
    "LNURL error",
  );
  const tag = String(w.tag ?? "").trim();
  const [callback, k1] = [asStr(w.callback), asStr(w.k1)];
  const [minW, maxW] = [Number(w.minWithdrawable), Number(w.maxWithdrawable)];
  const finite = Number.isFinite(minW) && Number.isFinite(maxW);
  if (!(callback && k1 && finite) && tag.toLowerCase() !== "withdrawrequest")
    throw new LnurlTagMismatchError(tag);
  if (!callback) throw new Error("LNURL withdraw callback missing");
  requireHttps(callback);
  if (!k1) throw new Error("LNURL withdraw k1 missing");
  if (!finite) throw new Error("LNURL withdraw min/max missing");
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
  fallback?: LnurlFallback,
): Promise<void> => {
  const url = new URL(args.callback);
  url.searchParams.set("k1", args.k1);
  url.searchParams.set("pr", args.invoice);
  assertOk(
    await fetchLnurlJson(url.toString(), fallback),
    isStatus,
    "Invalid LNURL withdraw callback response",
    "LNURL withdraw failed",
  );
};
export const parseLnurlAuthTarget = (
  value: string,
): LnurlAuthPreview | null => {
  const requestUrl =
    decodeBech32Url(value) ?? schemeUrl(value, "keyauth") ?? toHttpsUrl(value);
  const url = requestUrl ? tryUrl(requestUrl) : null;
  if (!requestUrl || !url) return null;
  if (url.searchParams.get("tag")?.trim().toLowerCase() !== "login")
    return null;
  const k1 = url.searchParams.get("k1")?.trim() ?? "";
  if (!/^[0-9a-f]{64}$/i.test(k1)) return null;
  const raw = url.searchParams.get("action")?.trim().toLowerCase() ?? "";
  return {
    action: AUTH_ACTIONS.find((a) => a === raw) ?? "login",
    domain: url.hostname.toLowerCase(),
    k1: k1.toLowerCase(),
    requestUrl,
  };
};
export const isLnurlAuthTarget = (v: string) =>
  parseLnurlAuthTarget(v) !== null;
// Callback consumes k1, so try fallback first (reads non-CORS responses) and direct only if fallback throws.
export const submitLnurlAuth = async (
  args: { preview: LnurlAuthPreview; sign: LnurlAuthSigner },
  fallback?: LnurlFallback,
): Promise<void> => {
  requireHttps(args.preview.requestUrl);
  const { publicKeyHex, signatureHex } = await args.sign({
    challengeHex: args.preview.k1,
    domain: args.preview.domain,
  });
  const cb = new URL(args.preview.requestUrl);
  cb.searchParams.set("sig", signatureHex);
  cb.searchParams.set("key", publicKeyHex);
  const url = cb.toString();
  const res = fallback ? await fallback(url).catch(() => null) : null;
  const status = assertOk(
    res ? await readJsonResponse(res) : await fetchJsonDirect(url),
    isStatus,
    "Invalid LNURL-auth callback response",
    "LNURL-auth error",
  );
  if (String(status.status ?? "").toUpperCase() !== "OK")
    throw new Error("LNURL-auth was not confirmed");
};
