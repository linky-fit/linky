import { PrivateImage } from "@linky-fit/linkstr";
import { base64 } from "@scure/base";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { decodeBase64Url, encodeBase64Url } from "../utils/base64";
import { isRecord } from "../utils/unknown";
import { asNonEmptyString } from "../utils/validation";
import type { Translate } from "../i18n/index";

const PRIVATE_IMAGE_MESSAGE_TYPE = "linky.private_image.v1";
const PRIVATE_IMAGE_COMPACT_PREFIX = "linky:image:v1:";
export const PDF_FILE_TYPE = "application/pdf";
const PDF_MAGIC = "%PDF-";
// Base64url of a 2 MB payload plus the AES-GCM tag, rounded up — no valid
// attachment is stored larger than this, so anything bigger is refused
// before a single byte is buffered.
export const MAX_STORED_ATTACHMENT_BYTES = 3 * 1024 * 1024;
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

interface CompactPrivateImageMessagePayload {
  a: "g";
  e?: "b";
  f?: string;
  h?: number;
  k: string;
  m: string;
  n: string;
  o: string;
  s: number;
  t: "i1";
  u: string;
  w?: number;
  x: string;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
export const hexToBytesOrNull = (hex: string): Uint8Array | null => {
  try {
    return hexToBytes(hex.trim());
  } catch {
    return null;
  }
};

export const sha256Hex = (bytes: Uint8Array): string =>
  bytesToHex(sha256(bytes));

/** SHA-256 on the platform's crypto, which hashes a file without stalling Hermes. */
export const sha256HexAsync = async (bytes: Uint8Array): Promise<string> => {
  const subtle = globalThis.crypto?.subtle;
  if (typeof subtle?.digest === "function") {
    const digest = await subtle.digest("SHA-256", copyToArrayBuffer(bytes));
    return bytesToHex(new Uint8Array(digest));
  }
  return sha256Hex(bytes);
};

type NativeBase64FromArrayBuffer = (
  buffer: ArrayBuffer,
  urlSafe?: boolean,
) => string;
type NativeBase64ToArrayBuffer = (
  encoded: string,
  removeLinebreaks?: boolean,
) => ArrayBuffer;

const isNativeBase64FromArrayBuffer = (
  value: unknown,
): value is NativeBase64FromArrayBuffer => typeof value === "function";

const isNativeBase64ToArrayBuffer = (
  value: unknown,
): value is NativeBase64ToArrayBuffer => typeof value === "function";

const nativeBase64FromArrayBuffer = (): NativeBase64FromArrayBuffer | null => {
  const fn: unknown = Reflect.get(globalThis, "base64FromArrayBuffer");
  return isNativeBase64FromArrayBuffer(fn) ? fn : null;
};

const nativeBase64ToArrayBuffer = (): NativeBase64ToArrayBuffer | null => {
  const fn: unknown = Reflect.get(globalThis, "base64ToArrayBuffer");
  return isNativeBase64ToArrayBuffer(fn) ? fn : null;
};

// Hermes pure-JS @scure/base stalls for seconds on multi-MB attachments; use
// react-native-quick-base64's JSI global when react-native-quick-crypto installed it.
export const encodeBase64Fast = (
  bytes: Uint8Array,
  alphabet: "standard" | "url" = "standard",
): string => {
  const nativeEncode = nativeBase64FromArrayBuffer();
  if (nativeEncode !== null) {
    return nativeEncode(copyToArrayBuffer(bytes), alphabet === "url");
  }
  return alphabet === "url" ? encodeBase64Url(bytes) : base64.encode(bytes);
};

const BASE64_URL_CHARS = /^[A-Za-z0-9+/_-]*={0,2}$/;

export const decodeBase64UrlFast = (value: string): Uint8Array | null => {
  const nativeDecode = nativeBase64ToArrayBuffer();
  if (nativeDecode !== null) {
    const trimmed = value.trim();
    if (!BASE64_URL_CHARS.test(trimmed)) return null;
    const standard = trimmed.replace(/-/g, "+").replace(/_/g, "/");
    const pad = standard.length % 4;
    if (pad === 1) return null;
    const padded = pad === 0 ? standard : standard + "=".repeat(4 - pad);
    try {
      return new Uint8Array(nativeDecode(padded, false));
    } catch {
      return null;
    }
  }
  return decodeBase64Url(value);
};

const base64UrlToText = (value: string): string | null => {
  const bytes = decodeBase64Url(value);
  return bytes ? textDecoder.decode(bytes) : null;
};

const textToBase64Url = (value: string): string =>
  encodeBase64Url(textEncoder.encode(value));

export const copyToArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
};

const readPositiveInteger = (value: unknown): number | null => {
  if (typeof value !== "number") return null;
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.trunc(value);
};

export const isPdfFileType = (fileType: string): boolean =>
  fileType === PDF_FILE_TYPE;

export const isPrivatePdfPayload = (
  payload: PrivateImageMessagePayload,
): boolean => isPdfFileType(payload.fileType);

export const serializePrivateImageMessage = (
  payload: PrivateImageMessagePayload,
): string => {
  const compact: CompactPrivateImageMessagePayload = {
    a: "g",
    ...(payload.storageEncoding === "base64" ? { e: "b" } : {}),
    ...(payload.fileName !== undefined ? { f: payload.fileName } : {}),
    ...(payload.height !== undefined ? { h: payload.height } : {}),
    k: payload.key,
    m: payload.fileType,
    n: payload.nonce,
    o: payload.originalSha256,
    s: payload.encryptedSize,
    t: "i1",
    u: payload.url,
    ...(payload.width !== undefined ? { w: payload.width } : {}),
    x: payload.encryptedSha256,
  };
  return `${PRIVATE_IMAGE_COMPACT_PREFIX}${textToBase64Url(
    JSON.stringify(compact),
  )}`;
};

export const privateImagePayload = ({
  width,
  height,
  fileName,
  ...image
}: PrivateImage): PrivateImageMessagePayload => ({
  ...image,
  type: PRIVATE_IMAGE_MESSAGE_TYPE,
  ...(width !== undefined && height !== undefined ? { width, height } : {}),
  ...(fileName !== undefined ? { fileName } : {}),
});

/** The stored message content of an uploaded image. */
export const privateImageMessageContent = (image: PrivateImage): string =>
  serializePrivateImageMessage(privateImagePayload(image));

const parsePrivateImageRecord = (
  parsed: Record<string, unknown>,
): PrivateImageMessagePayload | null => {
  const isCompact = parsed.t === "i1";
  if (!isCompact && parsed.type !== PRIVATE_IMAGE_MESSAGE_TYPE) return null;

  const url = asNonEmptyString(isCompact ? parsed.u : parsed.url);
  const fileType = asNonEmptyString(isCompact ? parsed.m : parsed.fileType);
  const encryptionAlgorithm = isCompact
    ? parsed.a === "g"
      ? "aes-gcm"
      : null
    : asNonEmptyString(parsed.encryptionAlgorithm);
  const key = asNonEmptyString(isCompact ? parsed.k : parsed.key);
  const nonce = asNonEmptyString(isCompact ? parsed.n : parsed.nonce);
  const encryptedSha256 = asNonEmptyString(
    isCompact ? parsed.x : parsed.encryptedSha256,
  );
  const originalSha256 = asNonEmptyString(
    isCompact ? parsed.o : parsed.originalSha256,
  );
  const storageEncodingValue = isCompact ? parsed.e : parsed.storageEncoding;
  const storageEncoding =
    storageEncodingValue === "b" || storageEncodingValue === "base64"
      ? "base64"
      : storageEncodingValue === undefined || storageEncodingValue === "raw"
        ? "raw"
        : null;
  const encryptedSize = readPositiveInteger(
    isCompact ? parsed.s : parsed.encryptedSize,
  );
  const widthValue = isCompact ? parsed.w : parsed.width;
  const heightValue = isCompact ? parsed.h : parsed.height;
  const hasDimensions = widthValue !== undefined || heightValue !== undefined;
  const width = readPositiveInteger(widthValue);
  const height = readPositiveInteger(heightValue);
  const fileName = asNonEmptyString(isCompact ? parsed.f : parsed.fileName);

  if (
    !url ||
    !fileType ||
    encryptionAlgorithm !== "aes-gcm" ||
    !key ||
    !nonce ||
    !encryptedSha256 ||
    !originalSha256 ||
    !storageEncoding ||
    !encryptedSize ||
    encryptedSize > MAX_STORED_ATTACHMENT_BYTES ||
    (hasDimensions && (!width || !height))
  ) {
    return null;
  }

  return {
    encryptedSha256: encryptedSha256.toLowerCase(),
    encryptedSize,
    encryptionAlgorithm,
    fileType,
    key: key.toLowerCase(),
    nonce: nonce.toLowerCase(),
    originalSha256: originalSha256.toLowerCase(),
    storageEncoding,
    type: PRIVATE_IMAGE_MESSAGE_TYPE,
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

  if (text.startsWith(PRIVATE_IMAGE_COMPACT_PREFIX)) {
    const encoded = text.slice(PRIVATE_IMAGE_COMPACT_PREFIX.length);
    const jsonText = base64UrlToText(encoded);
    if (!jsonText) return null;
    let compactParsed: unknown;
    try {
      compactParsed = JSON.parse(jsonText);
    } catch {
      return null;
    }
    if (!isRecord(compactParsed)) return null;
    return parsePrivateImageRecord(compactParsed);
  }
  if (!text.startsWith("{")) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  return parsePrivateImageRecord(parsed);
};

const readBodyExactly = async (
  response: Response,
  expectedBytes: number,
): Promise<Uint8Array | null> => {
  const declared = Number(response.headers.get("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared !== expectedBytes) return null;
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.byteLength === expectedBytes ? bytes : null;
  }

  const bytes = new Uint8Array(expectedBytes);
  let received = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (received + value.byteLength > expectedBytes) return null;
      bytes.set(value, received);
      received += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  return received === expectedBytes ? bytes : null;
};

const hasPdfMagic = (bytes: Uint8Array): boolean =>
  textDecoder.decode(bytes.subarray(0, PDF_MAGIC.length)) === PDF_MAGIC;

/** What decrypting needs, which a message payload and a wire `PrivateImage` both hold. */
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

/** Only the bytes served by the attachment host, addressed by their verified hash. */
export interface CiphertextCache {
  read(hash: string): Promise<Uint8Array | undefined>;
  write(hash: string, bytes: Uint8Array): Promise<void>;
}

const downloadCiphertext = async (
  payload: PrivateImageSource,
): Promise<Uint8Array> => {
  const response = await fetch(payload.url);
  if (!response.ok) throw new Error("chat-image-download-failed");

  const storedBytes = await readBodyExactly(response, payload.encryptedSize);
  if (!storedBytes) throw new Error("chat-image-size-mismatch");
  if ((await sha256HexAsync(storedBytes)) !== payload.encryptedSha256) {
    throw new Error("chat-image-hash-mismatch");
  }
  return storedBytes;
};

const decryptPrivateImageBytes = async (
  payload: PrivateImageSource,
  cache?: CiphertextCache,
): Promise<Uint8Array<ArrayBuffer>> => {
  const { encryptedSha256: hash, encryptedSize } = payload;
  if (encryptedSize > MAX_STORED_ATTACHMENT_BYTES)
    throw new Error("chat-image-size-mismatch");
  const cached = /^[a-f0-9]{64}$/.test(hash)
    ? await cache?.read(hash).catch(() => undefined)
    : undefined;
  const hit =
    cached &&
    cached.length === encryptedSize &&
    (await sha256HexAsync(cached)) === hash;
  const storedBytes = hit ? cached : await downloadCiphertext(payload);
  const encryptedBytes =
    payload.storageEncoding === "base64"
      ? decodeBase64UrlFast(textDecoder.decode(storedBytes))
      : storedBytes;
  if (!encryptedBytes) throw new Error("chat-image-invalid-encoding");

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
  const decryptedBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: copyToArrayBuffer(nonceBytes) },
    cryptoKey,
    copyToArrayBuffer(encryptedBytes),
  );
  const decryptedBytes = new Uint8Array(decryptedBuffer);

  if ((await sha256HexAsync(decryptedBytes)) !== payload.originalSha256) {
    throw new Error("chat-image-original-hash-mismatch");
  }
  if (isPdfFileType(payload.fileType) && !hasPdfMagic(decryptedBytes)) {
    throw new Error("chat-file-not-pdf");
  }
  if (!hit) await cache?.write(hash, storedBytes).catch(() => undefined);
  return decryptedBytes;
};

export const decryptPrivateImageMessage = async (
  payload: PrivateImageSource,
): Promise<Blob> =>
  new Blob([await decryptPrivateImageBytes(payload)], {
    type: payload.fileType,
  });

/** The decrypted file as a `data:` URI, which the image views of every platform load. */
export const decryptPrivateImageDataUri = async (
  payload: PrivateImageSource,
  cache?: CiphertextCache,
): Promise<string> =>
  `data:${payload.fileType};base64,${encodeBase64Fast(await decryptPrivateImageBytes(payload, cache))}`;

export const privateImagePreviewText = (
  t: Translate,
  payload: PrivateImageMessagePayload,
): string =>
  isPrivatePdfPayload(payload) ? t("chatPdfMessage") : t("chatImageMessage");
