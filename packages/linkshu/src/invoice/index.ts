import { bytesToHex } from "@noble/hashes/utils.js";
import { bech32 } from "@scure/base";
import { decode } from "light-bolt11-decoder";
import { isLightningAddress } from "../lnurl/lightningAddress";

export interface ParsedLnurlPayMetadata {
  description: string | null;
  lightningAddress: string | null;
}
export const parseLnurlPayMetadata = (
  metadata: string | null,
): ParsedLnurlPayMetadata | null => {
  if (!metadata) return null;
  try {
    const parsed: unknown = JSON.parse(metadata);
    if (!Array.isArray(parsed)) return null;
    let hasText = false;
    let description: string | null = null;
    let lightningAddress: string | null = null;
    for (const e of parsed) {
      if (
        !Array.isArray(e) ||
        typeof e[0] !== "string" ||
        typeof e[1] !== "string"
      )
        continue;
      const [mime, val] = [e[0].trim().toLowerCase(), e[1].trim()];
      if (mime === "text/plain") {
        hasText = true;
        if (val && description === null) description = val;
      } else if (
        mime === "text/identifier" &&
        lightningAddress === null &&
        isLightningAddress(val)
      )
        lightningAddress = val;
    }
    return hasText ? { description, lightningAddress } : null;
  } catch {
    return null;
  }
};
/** Extracts the `text/plain` entry when a Lightning description holds LUD-06 metadata JSON. */
export const formatLightningDescription = (
  desc: string | null,
): string | null => {
  const t = desc?.trim();
  return t?.startsWith("[")
    ? (parseLnurlPayMetadata(t)?.description ?? desc)
    : desc;
};
const PREFIX_RE = /^(lnbcrt|lnbc|lntb)/i;
const WORD_LIMIT = 5_000;
const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const UNIT_MSAT: Readonly<Record<string, bigint>> = {
  "": 100_000_000_000n,
  m: 100_000_000n,
  u: 100_000n,
  n: 100n,
};
const MAX_MSAT = BigInt(Number.MAX_SAFE_INTEGER);
const RESERVES = [0, 1, 2, 3, 5, 8, 13, 21];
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
export const parseBolt11AmountMsat = (invoice: string): number | null => {
  const sep = invoice.lastIndexOf("1");
  const hrp = sep > 0 ? invoice.slice(0, sep).toLowerCase() : "";
  if (!PREFIX_RE.test(hrp)) return null;
  const part = hrp.replace(PREFIX_RE, "");
  if (!part) return null;
  const unit = part.slice(-1);
  const hasUnit = /[munp]/.test(unit);
  const digits = hasUnit ? part.slice(0, -1) : part;
  if (!/^\d+$/.test(digits)) return null;
  const msat =
    unit === "p"
      ? digits.endsWith("0") && digits.length > 1
        ? BigInt(digits.slice(0, -1))
        : 0n
      : BigInt(digits) * (UNIT_MSAT[hasUnit ? unit : ""] ?? 0n);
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
const readBolt11 = (invoice: string) => {
  let words: number[] | undefined;
  try {
    words = bech32.decodeUnsafe(invoice.toLowerCase(), WORD_LIMIT)?.words;
  } catch {
    return null;
  }
  if (!words || words.length < 7) return null;
  const tags: Array<[number, number[]]> = [];
  if (words.length > 104) {
    const body = words.slice(7, -104);
    for (let i = 0; i + 3 <= body.length; ) {
      const tag = body[i];
      const len = wordNum(body.slice(i + 1, i + 3));
      if (tag === undefined || len === null || i + 3 + len > body.length) break;
      tags.push([tag, body.slice(i + 3, i + 3 + len)]);
      i += 3 + len;
    }
  }
  return { ts: wordNum(words.slice(0, 7)), tags };
};
export const getLightningInvoicePreview = (
  raw: string,
): LightningInvoicePreview | null => {
  const invoice = raw.trim();
  if (!PREFIX_RE.test(invoice)) return null;
  const msat = parseBolt11AmountMsat(invoice);
  const preview: LightningInvoicePreview = {
    invoice,
    amountSat: msat === null ? null : Math.ceil(msat / 1000),
    description: null,
    expiresAtSec: null,
  };
  const parsed = readBolt11(invoice);
  if (!parsed) return preview;
  let expiry: number | null = null;
  try {
    for (const [tag, data] of parsed.tags) {
      if (tag === CHARSET.indexOf("d") && preview.description === null) {
        const d = formatLightningDescription(
          new TextDecoder().decode(bech32.fromWords(data)).trim(),
        );
        if (d) preview.description = d;
      } else if (tag === CHARSET.indexOf("x") && expiry === null) {
        const e = wordNum(data);
        if (e !== null && e > 0) expiry = e;
      }
    }
  } catch {
    return preview;
  }
  if (parsed.ts !== null && parsed.ts > 0)
    preview.expiresAtSec = parsed.ts + (expiry ?? 3600);
  return preview;
};
export const getLightningInvoiceDescriptionHashHex = (
  raw: string,
): string | null => {
  const invoice = raw.trim();
  const parsed = PREFIX_RE.test(invoice) ? readBolt11(invoice) : null;
  if (!parsed) return null;
  try {
    for (const [tag, data] of parsed.tags)
      if (tag === CHARSET.indexOf("h") && data.length === 52) {
        const b = bech32.fromWords(data);
        if (b.length === 32) return bytesToHex(b);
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
  if (invoice.length > WORD_LIMIT) return null;
  try {
    const { sections } = decode(invoice);
    const msat = Number(sections.find((s) => s.name === "amount")?.value);
    const ts = sections.find((s) => s.name === "timestamp")?.value;
    const hash = sections.find((s) => s.name === "payment_hash")?.value;
    const sig = sections.find((s) => s.name === "signature")?.value;
    if (
      !Number.isSafeInteger(msat) ||
      msat <= 0 ||
      ts === undefined ||
      !Number.isSafeInteger(ts) ||
      !hash ||
      !/^[a-f0-9]{64}$/i.test(hash) ||
      !sig ||
      !/^[a-f0-9]{128}0[0-3]$/i.test(sig)
    )
      return null;
    const expiresAtSec =
      ts + (sections.find((s) => s.name === "expiry")?.value ?? 3600);
    if (!Number.isSafeInteger(expiresAtSec) || expiresAtSec <= ts) return null;
    return {
      invoice,
      amountSat: Math.ceil(msat / 1000),
      expiresAtSec,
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
  const diff = (a: string | undefined, b: string | undefined) => {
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
  requestedSat: number,
  availableSat: number,
): number[] => {
  const req = Math.trunc(requestedSat);
  if (!Number.isFinite(req) || req <= 0) return [];
  return req !== Math.trunc(availableSat)
    ? [req]
    : RESERVES.map((r) => req - r).filter((c) => c > 0);
};
export const isRetryablePaymentAmountFailure = (msg: string) =>
  /insufficient funds|not enough (funds|balance|inputs provided for melt)|amount out of lnurl range/i.test(
    msg,
  );
export const buildPaymentFailureAmountAttempts = (
  requestedSat: number,
  errorMessage: string,
): number[] => {
  const req = Math.trunc(requestedSat);
  if (
    !Number.isFinite(req) ||
    req <= 1 ||
    !isRetryablePaymentAmountFailure(errorMessage)
  )
    return [];
  const shortage = getPaymentAmountShortage(errorMessage);
  const cands = [
    ...(shortage !== null ? [req - shortage, req - shortage - 1] : []),
    ...RESERVES.filter((r) => r > 0).map((r) => req - r),
  ]
    .map(Math.trunc)
    .filter((c) => Number.isFinite(c) && c > 0 && c < req);
  return [...new Set(cands)];
};
