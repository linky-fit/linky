import {
  makeBlossomUploadAuthHeader,
  NostrSecretKey,
  PrivateImage,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { bytesToHex } from "@noble/hashes/utils.js";
import { Schema } from "effect";
import { encodeBase64Url } from "@linky-fit/linky-core/utils/base64";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { asNonEmptyString } from "@linky-fit/linky-core/utils/validation";
import { isRecord } from "@linky-fit/linky-core/utils/unknown";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import {
  copyToArrayBuffer,
  hexToBytesOrNull,
  isPdfFileType,
  PDF_FILE_TYPE,
  sha256Hex,
} from "@linky-fit/linky-core/lib/privateImageMessage";
import {
  BLOSSOM_SERVER_URL,
  getBlossomUploadProxyUrl,
} from "../../utils/blossomUploadProxy";

const textEncoder = new TextEncoder();

const BLOSSOM_UPLOAD_SERVERS = [BLOSSOM_SERVER_URL];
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

const loadImage = async (file: File): Promise<HTMLImageElement> => {
  const objectUrl = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("image-load-failed"));
      image.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
};

const canvasToBlob = async (
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob> =>
  await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("image-encode-failed"));
      },
      type,
      quality,
    );
  });

const isPdfFile = (file: File): boolean =>
  isPdfFileType(file.type) || (file.type === "" && /\.pdf$/i.test(file.name));

/** i18n key of the reason the file can't be sent, or null when it can. */
export const getChatAttachmentRejection = (file: File): I18nKey | null => {
  if (isPdfFile(file)) {
    return file.size > MAX_PDF_BYTES ? "chatPdfTooLarge" : null;
  }
  if (!file.type.startsWith("image/")) return "chatAttachmentUnsupported";
  return file.size > MAX_IMAGE_SOURCE_BYTES ? "chatImageTooLarge" : null;
};

const readPdfBytes = async (file: File): Promise<PreparedPrivateFileBytes> => {
  if (file.size > MAX_PDF_BYTES) throw new Error("chat-file-too-large");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const fileName = file.name.trim();
  return {
    bytes,
    fileType: PDF_FILE_TYPE,
    ...(fileName ? { fileName } : {}),
  };
};

const resizeImageToJpegBytes = async (
  file: File,
): Promise<PreparedPrivateFileBytes> => {
  if (!file.type.startsWith("image/")) {
    throw new Error("chat-image-unsupported");
  }
  if (file.size > MAX_IMAGE_SOURCE_BYTES) {
    throw new Error("chat-image-too-large");
  }

  const image = await loadImage(file);
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  if (!sourceWidth || !sourceHeight) throw new Error("chat-image-invalid");

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("chat-image-canvas-unavailable");

  let maxSide = MAX_IMAGE_SIDE_PX;
  let quality = IMAGE_JPEG_QUALITY;
  while (maxSide >= MIN_IMAGE_SIDE_PX) {
    const scale = Math.min(1, maxSide / Math.max(sourceWidth, sourceHeight));
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));
    canvas.width = width;
    canvas.height = height;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, 0, 0, width, height);

    const blob = await canvasToBlob(canvas, "image/jpeg", quality);
    if (blob.size <= MAX_IMAGE_OUTPUT_BYTES) {
      return {
        bytes: new Uint8Array(await blob.arrayBuffer()),
        fileType: "image/jpeg",
        height,
        width,
      };
    }

    maxSide = Math.floor(maxSide * IMAGE_RESIZE_FACTOR);
    quality = Math.max(MIN_IMAGE_JPEG_QUALITY, quality - IMAGE_QUALITY_STEP);
  }

  throw new Error("chat-image-too-large");
};

const encryptImageBytes = async (file: File): Promise<PreparedPrivateImage> => {
  const source = isPdfFile(file)
    ? await readPdfBytes(file)
    : await resizeImageToJpegBytes(file);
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
  const storedBytes = textEncoder.encode(encodeBase64Url(encryptedBytes));

  return {
    encryptedBytes: storedBytes,
    encryptedSha256: sha256Hex(storedBytes),
    encryptedSize: storedBytes.byteLength,
    fileType: source.fileType,
    key,
    nonce,
    originalSha256: sha256Hex(source.bytes),
    ...(source.width !== undefined && source.height !== undefined
      ? { width: source.width, height: source.height }
      : {}),
    ...(source.fileName !== undefined ? { fileName: source.fileName } : {}),
  };
};

const uploadToBlossom = async (
  prepared: PreparedPrivateImage,
  auth: BlossomUploadAuth,
): Promise<UploadDescriptor> => {
  if (!isNostrSecretKey(auth.privateKey)) {
    throw new Error("chat-image-auth-failed");
  }
  let lastError: unknown = null;

  for (const server of BLOSSOM_UPLOAD_SERVERS) {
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
        const proxyUrl = getBlossomUploadProxyUrl();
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

/** Encrypts and uploads `file`, resized when it is an image; the reference anyone holding it decrypts the file with. */
export const uploadPrivateImage = async (
  file: File,
  auth: BlossomUploadAuth,
): Promise<PrivateImage> => {
  const prepared = await encryptImageBytes(file);
  const upload = await uploadToBlossom(prepared, auth);
  if (upload.sha256 !== prepared.encryptedSha256) {
    throw new Error("upload-hash-mismatch");
  }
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
    ...(prepared.fileName !== undefined ? { fileName: prepared.fileName } : {}),
  });
};
