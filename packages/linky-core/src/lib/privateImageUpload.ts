import {
  makeBlossomUploadAuthHeader,
  NostrSecretKey,
  PrivateImage,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { bytesToHex } from "@noble/hashes/utils.js";
import { Schema } from "effect";
import type { I18nKey } from "../i18n/index";
import { LocalizedError } from "../utils/localizedError";
import { asNonEmptyString } from "../utils/validation";
import { isRecord } from "../utils/unknown";
import { nowSeconds } from "../utils/time";
import {
  copyToArrayBuffer,
  encodeBase64Fast,
  hexToBytesOrNull,
  isPdfFileType,
  PDF_FILE_TYPE,
  sha256HexAsync,
} from "./privateImageMessage";

const textEncoder = new TextEncoder();

/** A file picked to send: a browser `File`, or a file a phone's picker returned. */
export interface PickedFile {
  readonly name: string;
  readonly type: string;
  readonly size: number;
  readonly arrayBuffer: () => Promise<ArrayBuffer>;
}

/** A JPEG the platform encoded; its bytes are read only when it is kept. */
export interface EncodedJpeg {
  readonly size: number;
  readonly bytes: () => Promise<Uint8Array>;
}

/** A picked image the platform decoded once, which it encodes as a JPEG at any size the upload tries. */
export interface DecodedImage {
  readonly width: number;
  readonly height: number;
  readonly toJpeg: (
    width: number,
    height: number,
    quality: number,
  ) => Promise<EncodedJpeg>;
}

/** Where encrypted files go: a Blossom server, and the proxy that relays to it when it cannot be reached. */
export interface BlossomServer {
  readonly url: string;
  readonly proxyUrl: () => string | null;
}

/** What the upload needs from a platform. */
export interface PrivateFileUploadPlatform<F extends PickedFile> {
  /** Rejects with `image-load-failed`, `chat-image-invalid` or `chat-image-canvas-unavailable`. */
  readonly decodeImage: (file: F) => Promise<DecodedImage>;
  readonly blossom: BlossomServer;
}

const MAX_IMAGE_SOURCE_BYTES = 20 * 1024 * 1024;
const MAX_PDF_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_SIDE_PX = 1280;
const MIN_IMAGE_SIDE_PX = 480;
const IMAGE_JPEG_QUALITY = 0.8;
const IMAGE_RESIZE_FACTOR = 0.8;
const IMAGE_QUALITY_STEP = 0.06;
const MIN_IMAGE_JPEG_QUALITY = 0.62;

interface PreparedPrivateFileBytes {
  bytes: Uint8Array;
  fileName?: string;
  fileType: string;
  height?: number;
  width?: number;
}

interface PreparedPrivateImage {
  encryptedBytes: Uint8Array;
  encryptedSha256: string;
  encryptedSize: number;
  fileName?: string;
  fileType: string;
  height?: number;
  key: string;
  nonce: string;
  originalSha256: string;
  width?: number;
}

interface UploadDescriptor {
  sha256: string;
  url: string;
}

interface BlossomUploadAuth {
  privateKey: Uint8Array;
}

const isNostrSecretKey = Schema.is(NostrSecretKey);

const randomHex = (byteLength: number): string => {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
};

type FileFacts = Pick<PickedFile, "name" | "type" | "size">;

const isPdfFile = (file: FileFacts): boolean =>
  isPdfFileType(file.type) || (file.type === "" && /\.pdf$/i.test(file.name));

/** i18n key of the reason the file can't be sent, or null when it can. */
export const getChatAttachmentRejection = (file: FileFacts): I18nKey | null => {
  if (isPdfFile(file)) {
    return file.size > MAX_PDF_BYTES ? "chatPdfTooLarge" : null;
  }
  if (!file.type.startsWith("image/")) return "chatAttachmentUnsupported";
  return file.size > MAX_IMAGE_SOURCE_BYTES ? "chatImageTooLarge" : null;
};

const readPdfBytes = async (
  file: PickedFile,
): Promise<PreparedPrivateFileBytes> => {
  if (file.size > MAX_PDF_BYTES) throw new LocalizedError("chatPdfTooLarge");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const fileName = file.name.trim();
  return {
    bytes,
    fileType: PDF_FILE_TYPE,
    ...(fileName ? { fileName } : {}),
  };
};

const resizeImageToJpegBytes = async <F extends PickedFile>(
  file: F,
  decodeImage: PrivateFileUploadPlatform<F>["decodeImage"],
): Promise<PreparedPrivateFileBytes> => {
  if (!file.type.startsWith("image/")) {
    throw new LocalizedError("chatAttachmentUnsupported");
  }
  if (file.size > MAX_IMAGE_SOURCE_BYTES) {
    throw new LocalizedError("chatImageTooLarge");
  }

  const image = await decodeImage(file);
  const sourceWidth = image.width;
  const sourceHeight = image.height;

  let maxSide = MAX_IMAGE_SIDE_PX;
  let quality = IMAGE_JPEG_QUALITY;
  while (maxSide >= MIN_IMAGE_SIDE_PX) {
    const scale = Math.min(1, maxSide / Math.max(sourceWidth, sourceHeight));
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));
    const jpeg = await image.toJpeg(width, height, quality);
    if (jpeg.size <= MAX_IMAGE_OUTPUT_BYTES) {
      return {
        bytes: await jpeg.bytes(),
        fileType: "image/jpeg",
        height,
        width,
      };
    }

    maxSide = Math.floor(maxSide * IMAGE_RESIZE_FACTOR);
    quality = Math.max(MIN_IMAGE_JPEG_QUALITY, quality - IMAGE_QUALITY_STEP);
  }

  throw new LocalizedError("chatImageTooLarge");
};

const encryptImageBytes = async <F extends PickedFile>(
  file: F,
  decodeImage: PrivateFileUploadPlatform<F>["decodeImage"],
): Promise<PreparedPrivateImage> => {
  const source = isPdfFile(file)
    ? await readPdfBytes(file)
    : await resizeImageToJpegBytes(file, decodeImage);
  const key = randomHex(32);
  const nonce = randomHex(12);
  const keyBytes = hexToBytesOrNull(key);
  const nonceBytes = hexToBytesOrNull(nonce);
  if (!keyBytes || !nonceBytes) throw new Error("chat-image-encryption-failed");

  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    copyToArrayBuffer(keyBytes),
    { name: "AES-GCM" },
    false,
    ["encrypt"],
  );
  const encryptedBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: copyToArrayBuffer(nonceBytes) },
    cryptoKey,
    copyToArrayBuffer(source.bytes),
  );
  const encryptedBytes = new Uint8Array(encryptedBuffer);
  const storedBytes = textEncoder.encode(
    encodeBase64Fast(encryptedBytes, "url"),
  );

  return {
    encryptedBytes: storedBytes,
    encryptedSha256: await sha256HexAsync(storedBytes),
    encryptedSize: storedBytes.byteLength,
    fileType: source.fileType,
    key,
    nonce,
    originalSha256: await sha256HexAsync(source.bytes),
    ...(source.width !== undefined && source.height !== undefined
      ? { width: source.width, height: source.height }
      : {}),
    ...(source.fileName !== undefined ? { fileName: source.fileName } : {}),
  };
};

const uploadToBlossom = async (
  prepared: PreparedPrivateImage,
  auth: BlossomUploadAuth,
  blossom: BlossomServer,
): Promise<UploadDescriptor> => {
  if (!isNostrSecretKey(auth.privateKey)) {
    throw new Error("chat-image-auth-failed");
  }
  let lastError: unknown = null;

  for (const server of [blossom.url]) {
    try {
      const baseUrl = server.replace(/\/+$/, "");
      const serverDomain = new URL(baseUrl).hostname.toLowerCase();
      const authHeader = makeBlossomUploadAuthHeader(
        { sha256: prepared.encryptedSha256, serverDomain },
        auth.privateKey,
        UnixSeconds.make(nowSeconds()),
      );
      const uploadBody = copyToArrayBuffer(prepared.encryptedBytes);
      let response: Response;
      try {
        response = await fetch(`${baseUrl}/upload`, {
          method: "PUT",
          headers: {
            Authorization: authHeader,
            "Content-Type": "text/plain;charset=UTF-8",
          },
          body: uploadBody,
        });
      } catch (error) {
        const proxyUrl = blossom.proxyUrl();
        if (proxyUrl === null) throw error;
        response = await fetch(proxyUrl, {
          method: "PUT",
          headers: {
            Authorization: authHeader,
            "Content-Type": "text/plain;charset=UTF-8",
            "X-SHA-256": prepared.encryptedSha256,
          },
          body: uploadBody,
        });
      }

      if (!response.ok) {
        throw new Error(`upload-failed:${response.status}`);
      }

      const json = await response.json();
      if (!isRecord(json)) throw new Error("upload-invalid-response");

      const url = asNonEmptyString(json.url);
      const sha = asNonEmptyString(json.sha256);
      if (!url || !sha) throw new Error("upload-invalid-response");
      if (sha.toLowerCase() !== prepared.encryptedSha256) {
        throw new Error("upload-hash-mismatch");
      }
      return { sha256: sha.toLowerCase(), url };
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("upload-failed");
};

/** Rethrows a failure with the copy that explains it, `key` unless it brought its own. */
const explainedBy =
  (key: I18nKey) =>
  (error: unknown): never => {
    throw error instanceof LocalizedError
      ? error
      : new LocalizedError(key, error);
  };

/**
 * Encrypts and uploads a file, resized when it is an image; resolves with the
 * reference anyone holding it decrypts the file with, and rejects with a
 * `LocalizedError`.
 */
export const makePrivateFileUpload =
  <F extends PickedFile>({
    decodeImage,
    blossom,
  }: PrivateFileUploadPlatform<F>) =>
  async (file: F, auth: BlossomUploadAuth): Promise<PrivateImage> => {
    const prepared = await encryptImageBytes(file, decodeImage).catch(
      explainedBy("chatAttachmentUnreadable"),
    );
    const upload = await uploadToBlossom(prepared, auth, blossom).catch(
      explainedBy("chatAttachmentUploadFailed"),
    );
    return new PrivateImage({
      encryptedSha256: prepared.encryptedSha256,
      encryptedSize: prepared.encryptedSize,
      encryptionAlgorithm: "aes-gcm",
      fileType: prepared.fileType,
      key: prepared.key,
      nonce: prepared.nonce,
      originalSha256: prepared.originalSha256,
      storageEncoding: "base64",
      url: upload.url,
      ...(prepared.width !== undefined && prepared.height !== undefined
        ? { width: prepared.width, height: prepared.height }
        : {}),
      ...(prepared.fileName !== undefined
        ? { fileName: prepared.fileName }
        : {}),
    });
  };
