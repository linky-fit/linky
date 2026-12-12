import {
  makeBlossomUploadAuthHeader,
  NostrSecretKey,
  PrivateImage,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { bytesToHex } from "@noble/hashes/utils.js";
import { Schema } from "effect";
import type { I18nKey } from "../i18n/index";
import { encodeBase64Url } from "../utils/base64";
import { nowSeconds } from "../utils/time";
import { isRecord } from "../utils/unknown";
import { asNonEmptyString } from "../utils/validation";
import {
  copyToArrayBuffer,
  isPdfFileType,
  PDF_FILE_TYPE,
  sha256Hex,
} from "./privateImageMessage";

export interface PickedFile {
  readonly name: string;
  readonly type: string;
  readonly size: number;
  readonly arrayBuffer: () => Promise<ArrayBuffer>;
}

export interface EncodedJpeg {
  readonly size: number;
  readonly bytes: () => Promise<Uint8Array>;
}

export interface DecodedImage {
  readonly width: number;
  readonly height: number;
  readonly toJpeg: (
    width: number,
    height: number,
    quality: number,
  ) => Promise<EncodedJpeg>;
}

export interface BlossomServer {
  readonly url: string;
  readonly proxyUrl: () => string | null;
}

const enc = new TextEncoder();
const MAX_SOURCE = 20 * 1024 * 1024;
const MAX_OUT = 2 * 1024 * 1024;
const isNostrSecretKey = Schema.is(NostrSecretKey);

const isPdfFile = (f: Pick<PickedFile, "name" | "type">): boolean =>
  isPdfFileType(f.type) || (f.type === "" && /\.pdf$/i.test(f.name));

export const getChatAttachmentRejection = (
  file: Pick<PickedFile, "name" | "type" | "size">,
): I18nKey | null =>
  isPdfFile(file)
    ? file.size > MAX_OUT
      ? "chatPdfTooLarge"
      : null
    : !file.type.startsWith("image/")
      ? "chatAttachmentUnsupported"
      : file.size > MAX_SOURCE
        ? "chatImageTooLarge"
        : null;

const prepareSource = async <F extends PickedFile>(
  file: F,
  decodeImage: (file: F) => Promise<DecodedImage>,
): Promise<{
  bytes: Uint8Array;
  fileName?: string;
  fileType: string;
  height?: number;
  width?: number;
}> => {
  if (isPdfFile(file)) {
    if (file.size > MAX_OUT) throw new Error("chat-file-too-large");
    const fileName = file.name.trim();
    return {
      bytes: new Uint8Array(await file.arrayBuffer()),
      fileType: PDF_FILE_TYPE,
      ...(fileName ? { fileName } : {}),
    };
  }
  if (!file.type.startsWith("image/"))
    throw new Error("chat-image-unsupported");
  if (file.size > MAX_SOURCE) throw new Error("chat-image-too-large");
  const img = await decodeImage(file);
  for (
    let maxSide = 1280, quality = 0.8;
    maxSide >= 480;
    maxSide = Math.floor(maxSide * 0.8),
      quality = Math.max(0.62, quality - 0.06)
  ) {
    const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const jpeg = await img.toJpeg(width, height, quality);
    if (jpeg.size <= MAX_OUT)
      return {
        bytes: await jpeg.bytes(),
        fileType: "image/jpeg",
        height,
        width,
      };
  }
  throw new Error("chat-image-too-large");
};

export const makePrivateFileUpload =
  <F extends PickedFile>({
    decodeImage,
    blossom,
  }: {
    readonly decodeImage: (file: F) => Promise<DecodedImage>;
    readonly blossom: BlossomServer;
  }) =>
  async (file: F, auth: { privateKey: Uint8Array }): Promise<PrivateImage> => {
    const source = await prepareSource(file, decodeImage);
    const keyBytes = crypto.getRandomValues(new Uint8Array(32));
    const nonceBytes = crypto.getRandomValues(new Uint8Array(12));
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      copyToArrayBuffer(keyBytes),
      { name: "AES-GCM" },
      false,
      ["encrypt"],
    );
    const encrypted = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: copyToArrayBuffer(nonceBytes) },
        cryptoKey,
        copyToArrayBuffer(source.bytes),
      ),
    );
    const stored = enc.encode(encodeBase64Url(encrypted));
    const encryptedSha256 = sha256Hex(stored);

    if (!isNostrSecretKey(auth.privateKey))
      throw new Error("chat-image-auth-failed");
    const baseUrl = blossom.url.replace(/\/+$/, "");
    const authHeader = makeBlossomUploadAuthHeader(
      {
        sha256: encryptedSha256,
        serverDomain: new URL(baseUrl).hostname.toLowerCase(),
      },
      auth.privateKey,
      UnixSeconds.make(nowSeconds()),
    );
    const body = copyToArrayBuffer(stored);
    const headers = {
      Authorization: authHeader,
      "Content-Type": "text/plain;charset=UTF-8",
    };
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/upload`, {
        method: "PUT",
        headers,
        body,
      });
    } catch (error) {
      const proxyUrl = blossom.proxyUrl();
      if (proxyUrl === null) throw error;
      response = await fetch(proxyUrl, {
        method: "PUT",
        headers: { ...headers, "X-SHA-256": encryptedSha256 },
        body,
      });
    }
    if (!response.ok) throw new Error(`upload-failed:${response.status}`);
    const json = await response.json();
    if (!isRecord(json)) throw new Error("upload-invalid-response");
    const url = asNonEmptyString(json.url);
    const sha = asNonEmptyString(json.sha256);
    if (!url || !sha) throw new Error("upload-invalid-response");
    if (sha.toLowerCase() !== encryptedSha256)
      throw new Error("upload-hash-mismatch");

    return new PrivateImage({
      encryptedSha256,
      encryptedSize: stored.byteLength,
      encryptionAlgorithm: "aes-gcm",
      fileType: source.fileType,
      key: bytesToHex(keyBytes),
      nonce: bytesToHex(nonceBytes),
      originalSha256: sha256Hex(source.bytes),
      storageEncoding: "base64",
      url,
      ...(source.width !== undefined && source.height !== undefined
        ? { width: source.width, height: source.height }
        : {}),
      ...(source.fileName !== undefined ? { fileName: source.fileName } : {}),
    });
  };
