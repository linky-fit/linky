import type { PrivateImage } from "@linky-fit/linkstr";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { base64 } from "@scure/base";
import type { I18nKey, Translate } from "../i18n/index";
import { decodeBase64Url, encodeBase64Url } from "../utils/base64";
import { getUnknownErrorMessage, isRecord } from "../utils/unknown";
import { asNonEmptyString as ne } from "../utils/validation";
const TYPE_V1 = "linky.private_image.v1";
const PREFIX = "linky:image:v1:";
export const PDF_FILE_TYPE = "application/pdf";
const enc = new TextEncoder();
const dec = new TextDecoder();
export interface PrivateImageMessagePayload {
  encryptedSha256: string;
  encryptedSize: number;
  encryptionAlgorithm: "aes-gcm";
  fileName?: string;
  fileType: string;
  height?: number;
  key: string;
  nonce: string;
  originalSha256: string;
  storageEncoding: "base64" | "raw";
  type: "linky.private_image.v1";
  url: string;
  width?: number;
}
export type PrivateImageSource = Omit<
  PrivateImageMessagePayload,
  "encryptionAlgorithm" | "fileName" | "height" | "type" | "width"
>;
const hexOrNull = (h: string): Uint8Array | null => {
  try {
    return hexToBytes(h.trim());
  } catch {
    return null;
  }
};
export const sha256Hex = (b: Uint8Array): string => bytesToHex(sha256(b));
export const copyToArrayBuffer = (b: Uint8Array): ArrayBuffer => {
  const buf = new ArrayBuffer(b.byteLength);
  new Uint8Array(buf).set(b);
  return buf;
};
const sha256Async = async (b: Uint8Array) => {
  const sub = globalThis.crypto?.subtle;
  if (typeof sub?.digest !== "function") return sha256Hex(b);
  return bytesToHex(
    new Uint8Array(await sub.digest("SHA-256", copyToArrayBuffer(b))),
  );
};
// JSI base64 globals on Hermes avoid stalling on multi-MB files.
const encB64 = (b: Uint8Array): string => {
  const fn: unknown = Reflect.get(globalThis, "base64FromArrayBuffer");
  return typeof fn === "function"
    ? String(fn(copyToArrayBuffer(b), false))
    : base64.encode(b);
};
const decB64Url = (v: string): Uint8Array | null => {
  const fn: unknown = Reflect.get(globalThis, "base64ToArrayBuffer");
  if (typeof fn !== "function") return decodeBase64Url(v);
  const t = v.trim();
  if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(t)) return null;
  const std = t.replace(/-/g, "+").replace(/_/g, "/");
  const pad = std.length % 4;
  if (pad === 1) return null;
  try {
    const buf: unknown = fn(pad ? std + "=".repeat(4 - pad) : std, false);
    return buf instanceof ArrayBuffer ? new Uint8Array(buf) : null;
  } catch {
    return null;
  }
};
const posInt = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.trunc(v) : null;
export const isPdfFileType = (t: string): boolean => t === PDF_FILE_TYPE;
export const isPrivatePdfPayload = (p: PrivateImageMessagePayload): boolean =>
  p.fileType === PDF_FILE_TYPE;
const ERR: Record<string, I18nKey> = {
  "chat-file-too-large": "chatPdfTooLarge",
  "chat-image-too-large": "chatImageTooLarge",
  "chat-image-unsupported": "chatAttachmentUnsupported",
};
export const chatAttachmentErrorKey = (e: unknown): I18nKey | null =>
  ERR[getUnknownErrorMessage(e, "")] ?? null;
export const serializePrivateImageMessage = (
  p: PrivateImageMessagePayload,
): string => {
  const obj = {
    a: "g",
    t: "i1",
    k: p.key,
    m: p.fileType,
    n: p.nonce,
    o: p.originalSha256,
    s: p.encryptedSize,
    u: p.url,
    x: p.encryptedSha256,
    ...(p.storageEncoding === "base64" ? { e: "b" } : {}),
    ...(p.fileName !== undefined ? { f: p.fileName } : {}),
    ...(p.height !== undefined ? { h: p.height } : {}),
    ...(p.width !== undefined ? { w: p.width } : {}),
  };
  return `${PREFIX}${encodeBase64Url(enc.encode(JSON.stringify(obj)))}`;
};
export const privateImageMessageContent = (img: PrivateImage): string => {
  const { width, height, fileName, ...rest } = img;
  return serializePrivateImageMessage({
    ...rest,
    type: TYPE_V1,
    ...(width !== undefined && height !== undefined ? { width, height } : {}),
    ...(fileName !== undefined ? { fileName } : {}),
  });
};
const parseRecord = (
  r: Record<string, unknown>,
): PrivateImageMessagePayload | null => {
  const c = r.t === "i1";
  if (!c && r.type !== TYPE_V1) return null;
  const g = (s: string, f: string) => (c ? r[s] : r[f]);
  const url = ne(g("u", "url"));
  const fileType = ne(g("m", "fileType"));
  const alg = c ? (r.a === "g" ? "aes-gcm" : null) : ne(r.encryptionAlgorithm);
  const key = ne(g("k", "key"));
  const nonce = ne(g("n", "nonce"));
  const encSha = ne(g("x", "encryptedSha256"));
  const origSha = ne(g("o", "originalSha256"));
  const ev = g("e", "storageEncoding");
  const se =
    ev === "b" || ev === "base64"
      ? "base64"
      : ev === undefined || ev === "raw"
        ? "raw"
        : null;
  const sz = posInt(g("s", "encryptedSize"));
  const wv = g("w", "width");
  const hv = g("h", "height");
  const w = posInt(wv);
  const h = posInt(hv);
  const fileName = ne(g("f", "fileName"));
  if (
    !url ||
    !fileType ||
    alg !== "aes-gcm" ||
    !key ||
    !nonce ||
    !encSha ||
    !origSha
  )
    return null;
  if (!se || !sz || sz > 3 * 1024 * 1024) return null;
  if ((wv !== undefined || hv !== undefined) && (!w || !h)) return null;
  return {
    encryptedSha256: encSha.toLowerCase(),
    encryptedSize: sz,
    encryptionAlgorithm: alg,
    fileType,
    key: key.toLowerCase(),
    nonce: nonce.toLowerCase(),
    originalSha256: origSha.toLowerCase(),
    storageEncoding: se,
    type: TYPE_V1,
    url,
    ...(w && h ? { width: w, height: h } : {}),
    ...(fileName ? { fileName } : {}),
  };
};
export const parsePrivateImageMessage = (
  content: unknown,
): PrivateImageMessagePayload | null => {
  const text = ne(content);
  if (!text) return null;
  const raw = text.startsWith(PREFIX)
    ? decodeBase64Url(text.slice(PREFIX.length))
    : null;
  const json = raw ? dec.decode(raw) : text.startsWith("{") ? text : null;
  if (!json) return null;
  try {
    const parsed: unknown = JSON.parse(json);
    return isRecord(parsed) ? parseRecord(parsed) : null;
  } catch {
    return null;
  }
};
const readExact = async (res: Response, exp: number) => {
  const decl = Number(res.headers.get("content-length") ?? NaN);
  if (Number.isFinite(decl) && decl !== exp) return null;
  if (!res.body) {
    const b = new Uint8Array(await res.arrayBuffer());
    return b.byteLength === exp ? b : null;
  }
  const out = new Uint8Array(exp);
  let got = 0;
  const rd = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      if (got + value.byteLength > exp) return null;
      out.set(value, got);
      got += value.byteLength;
    }
  } finally {
    rd.releaseLock();
  }
  return got === exp ? out : null;
};
const decryptBytes = async (p: PrivateImageSource) => {
  const res = await fetch(p.url);
  if (!res.ok) throw new Error("chat-image-download-failed");
  const stored = await readExact(res, p.encryptedSize);
  if (!stored) throw new Error("chat-image-size-mismatch");
  if ((await sha256Async(stored)) !== p.encryptedSha256)
    throw new Error("chat-image-hash-mismatch");
  const ct =
    p.storageEncoding === "base64" ? decB64Url(dec.decode(stored)) : stored;
  if (!ct) throw new Error("chat-image-invalid-encoding");
  const key = hexOrNull(p.key);
  const nonce = hexOrNull(p.nonce);
  if (!key || !nonce) throw new Error("chat-image-invalid-key");
  const ck = await crypto.subtle.importKey(
    "raw",
    copyToArrayBuffer(key),
    { name: "AES-GCM" },
    false,
    ["decrypt"],
  );
  const buf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: copyToArrayBuffer(nonce) },
    ck,
    copyToArrayBuffer(ct),
  );
  const out = new Uint8Array(buf);
  if ((await sha256Async(out)) !== p.originalSha256)
    throw new Error("chat-image-original-hash-mismatch");
  if (isPdfFileType(p.fileType) && dec.decode(out.subarray(0, 5)) !== "%PDF-")
    throw new Error("chat-file-not-pdf");
  return out;
};
export const decryptPrivateImageMessage = async (
  p: PrivateImageSource,
): Promise<Blob> => new Blob([await decryptBytes(p)], { type: p.fileType });
export const decryptPrivateImageDataUri = async (
  p: PrivateImageSource,
): Promise<string> =>
  `data:${p.fileType};base64,${encB64(await decryptBytes(p))}`;
export const privateImagePreviewText = (
  t: Translate,
  p: PrivateImageMessagePayload,
): string =>
  isPrivatePdfPayload(p) ? t("chatPdfMessage") : t("chatImageMessage");
