import type { PrivateImage } from "@linky-fit/linkstr";
import { base64 } from "@scure/base";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { decodeBase64Url, encodeBase64Url } from "../utils/base64";
import { getUnknownErrorMessage, isRecord } from "../utils/unknown";
import { asNonEmptyString } from "../utils/validation";
import type { I18nKey, Translate } from "../i18n/index";

const TYPE_V1 = "linky.private_image.v1";
const COMPACT_PREFIX = "linky:image:v1:";
export const PDF_FILE_TYPE = "application/pdf";
const MAX_STORED_BYTES = 3 * 1024 * 1024;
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

export type PrivateImageSource = Pick<
  PrivateImageMessagePayload,
  | "encryptedSha256"
  | "encryptedSize"
  | "fileType"
  | "key"
  | "nonce"
  | "originalSha256"
  | "storageEncoding"
  | "url"
>;

export const hexToBytesOrNull = (hex: string): Uint8Array | null => {
  try {
    return hexToBytes(hex.trim());
  } catch {
    return null;
  }
};

export const sha256Hex = (bytes: Uint8Array): string =>
  bytesToHex(sha256(bytes));

export const copyToArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
  const buf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buf).set(bytes);
  return buf;
};

const sha256HexAsync = async (bytes: Uint8Array): Promise<string> => {
  const subtle = globalThis.crypto?.subtle;
  return typeof subtle?.digest === "function"
    ? bytesToHex(
        new Uint8Array(
          await subtle.digest("SHA-256", copyToArrayBuffer(bytes)),
        ),
      )
    : sha256Hex(bytes);
};

// Use react-native-quick-base64 JSI globals on Hermes to avoid stalling on multi-MB files.
const encodeBase64Fast = (bytes: Uint8Array): string => {
  const fn: unknown = Reflect.get(globalThis, "base64FromArrayBuffer");
  return typeof fn === "function"
    ? String(fn(copyToArrayBuffer(bytes), false))
    : base64.encode(bytes);
};

const decodeBase64UrlFast = (value: string): Uint8Array | null => {
  const fn: unknown = Reflect.get(globalThis, "base64ToArrayBuffer");
  if (typeof fn !== "function") return decodeBase64Url(value);
  const trimmed = value.trim();
  if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(trimmed)) return null;
  const std = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  const pad = std.length % 4;
  if (pad === 1) return null;
  try {
    const buf: unknown = fn(pad ? std + "=".repeat(4 - pad) : std, false);
    return buf instanceof ArrayBuffer ? new Uint8Array(buf) : null;
  } catch {
    return null;
  }
};

const posInt = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.trunc(v) : null;

export const isPdfFileType = (t: string): boolean => t === PDF_FILE_TYPE;
export const isPrivatePdfPayload = (p: PrivateImageMessagePayload): boolean =>
  p.fileType === PDF_FILE_TYPE;

const ATTACH_ERR: Record<string, I18nKey> = {
  "chat-file-too-large": "chatPdfTooLarge",
  "chat-image-too-large": "chatImageTooLarge",
  "chat-image-unsupported": "chatAttachmentUnsupported",
};

export const chatAttachmentErrorKey = (error: unknown): I18nKey | null =>
  ATTACH_ERR[getUnknownErrorMessage(error, "")] ?? null;

export const serializePrivateImageMessage = (
  p: PrivateImageMessagePayload,
): string =>
  `${COMPACT_PREFIX}${encodeBase64Url(
    enc.encode(
      JSON.stringify({
        a: "g",
        ...(p.storageEncoding === "base64" ? { e: "b" } : {}),
        ...(p.fileName !== undefined ? { f: p.fileName } : {}),
        ...(p.height !== undefined ? { h: p.height } : {}),
        k: p.key,
        m: p.fileType,
        n: p.nonce,
        o: p.originalSha256,
        s: p.encryptedSize,
        t: "i1",
        u: p.url,
        ...(p.width !== undefined ? { w: p.width } : {}),
        x: p.encryptedSha256,
      }),
    ),
  )}`;

export const privateImageMessageContent = ({
  width,
  height,
  fileName,
  ...image
}: PrivateImage): string =>
  serializePrivateImageMessage({
    ...image,
    type: TYPE_V1,
    ...(width !== undefined && height !== undefined ? { width, height } : {}),
    ...(fileName !== undefined ? { fileName } : {}),
  });

const parseRecord = (
  r: Record<string, unknown>,
): PrivateImageMessagePayload | null => {
  const c = r.t === "i1";
  if (!c && r.type !== TYPE_V1) return null;
  const url = asNonEmptyString(c ? r.u : r.url);
  const fileType = asNonEmptyString(c ? r.m : r.fileType);
  const alg = c
    ? r.a === "g"
      ? "aes-gcm"
      : null
    : asNonEmptyString(r.encryptionAlgorithm);
  const key = asNonEmptyString(c ? r.k : r.key);
  const nonce = asNonEmptyString(c ? r.n : r.nonce);
  const encSha = asNonEmptyString(c ? r.x : r.encryptedSha256);
  const origSha = asNonEmptyString(c ? r.o : r.originalSha256);
  const encVal = c ? r.e : r.storageEncoding;
  const storageEncoding =
    encVal === "b" || encVal === "base64"
      ? "base64"
      : encVal === undefined || encVal === "raw"
        ? "raw"
        : null;
  const encryptedSize = posInt(c ? r.s : r.encryptedSize);
  const wVal = c ? r.w : r.width;
  const hVal = c ? r.h : r.height;
  const width = posInt(wVal);
  const height = posInt(hVal);
  const fileName = asNonEmptyString(c ? r.f : r.fileName);
  if (
    !url ||
    !fileType ||
    alg !== "aes-gcm" ||
    !key ||
    !nonce ||
    !encSha ||
    !origSha ||
    !storageEncoding ||
    !encryptedSize ||
    encryptedSize > MAX_STORED_BYTES ||
    ((wVal !== undefined || hVal !== undefined) && (!width || !height))
  )
    return null;
  return {
    encryptedSha256: encSha.toLowerCase(),
    encryptedSize,
    encryptionAlgorithm: alg,
    fileType,
    key: key.toLowerCase(),
    nonce: nonce.toLowerCase(),
    originalSha256: origSha.toLowerCase(),
    storageEncoding,
    type: TYPE_V1,
    url,
    ...(width && height ? { width, height } : {}),
    ...(fileName ? { fileName } : {}),
  };
};

export const parsePrivateImageMessage = (
  content: unknown,
): PrivateImageMessagePayload | null => {
  const text = asNonEmptyString(content);
  if (!text) return null;
  let jsonText: string | null = null;
  if (text.startsWith(COMPACT_PREFIX)) {
    const bytes = decodeBase64Url(text.slice(COMPACT_PREFIX.length));
    jsonText = bytes ? dec.decode(bytes) : null;
  } else if (text.startsWith("{")) {
    jsonText = text;
  }
  if (!jsonText) return null;
  try {
    const parsed: unknown = JSON.parse(jsonText);
    return isRecord(parsed) ? parseRecord(parsed) : null;
  } catch {
    return null;
  }
};

const readBodyExactly = async (
  response: Response,
  expected: number,
): Promise<Uint8Array | null> => {
  const declared = Number(response.headers.get("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared !== expected) return null;
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.byteLength === expected ? bytes : null;
  }
  const bytes = new Uint8Array(expected);
  let received = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (received + value.byteLength > expected) return null;
      bytes.set(value, received);
      received += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  return received === expected ? bytes : null;
};

const decryptPrivateImageBytes = async (
  payload: PrivateImageSource,
): Promise<Uint8Array<ArrayBuffer>> => {
  const response = await fetch(payload.url);
  if (!response.ok) throw new Error("chat-image-download-failed");
  const stored = await readBodyExactly(response, payload.encryptedSize);
  if (!stored) throw new Error("chat-image-size-mismatch");
  if ((await sha256HexAsync(stored)) !== payload.encryptedSha256)
    throw new Error("chat-image-hash-mismatch");
  const encrypted =
    payload.storageEncoding === "base64"
      ? decodeBase64UrlFast(dec.decode(stored))
      : stored;
  if (!encrypted) throw new Error("chat-image-invalid-encoding");
  const keyBytes = hexToBytesOrNull(payload.key);
  const nonceBytes = hexToBytesOrNull(payload.nonce);
  if (!keyBytes || !nonceBytes) throw new Error("chat-image-invalid-key");
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    copyToArrayBuffer(keyBytes),
    { name: "AES-GCM" },
    false,
    ["decrypt"],
  );
  const decrypted = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: copyToArrayBuffer(nonceBytes) },
      cryptoKey,
      copyToArrayBuffer(encrypted),
    ),
  );
  if ((await sha256HexAsync(decrypted)) !== payload.originalSha256)
    throw new Error("chat-image-original-hash-mismatch");
  if (
    isPdfFileType(payload.fileType) &&
    dec.decode(decrypted.subarray(0, 5)) !== "%PDF-"
  )
    throw new Error("chat-file-not-pdf");
  return decrypted;
};

export const decryptPrivateImageMessage = async (
  payload: PrivateImageSource,
): Promise<Blob> =>
  new Blob([await decryptPrivateImageBytes(payload)], {
    type: payload.fileType,
  });

export const decryptPrivateImageDataUri = async (
  payload: PrivateImageSource,
): Promise<string> =>
  `data:${payload.fileType};base64,${encodeBase64Fast(await decryptPrivateImageBytes(payload))}`;

export const privateImagePreviewText = (
  t: Translate,
  payload: PrivateImageMessagePayload,
): string =>
  isPrivatePdfPayload(payload) ? t("chatPdfMessage") : t("chatImageMessage");
