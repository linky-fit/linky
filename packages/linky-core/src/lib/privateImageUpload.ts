import * as LSTR from "@linky-fit/linkstr";
import { bytesToHex } from "@noble/hashes/utils.js";
import { Schema } from "effect";
import type { I18nKey } from "../i18n/index";
import { encodeBase64Url } from "../utils/base64";
import { nowSeconds } from "../utils/time";
import { isRecord } from "../utils/unknown";
import { asNonEmptyString as ne } from "../utils/validation";
import * as PM from "./privateImageMessage";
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
  readonly toJpeg: (w: number, h: number, q: number) => Promise<EncodedJpeg>;
}
export interface BlossomServer {
  readonly url: string;
  readonly proxyUrl: () => string | null;
}
const enc = new TextEncoder();
const MAX_SRC = 20 * 1024 * 1024;
const MAX_OUT = 2 * 1024 * 1024;
const isSec = Schema.is(LSTR.NostrSecretKey);
const isPdf = (f: Pick<PickedFile, "name" | "type">) =>
  PM.isPdfFileType(f.type) || (f.type === "" && /\.pdf$/i.test(f.name));
export const getChatAttachmentRejection = (
  f: Pick<PickedFile, "name" | "type" | "size">,
): I18nKey | null => {
  if (isPdf(f)) return f.size > MAX_OUT ? "chatPdfTooLarge" : null;
  if (!f.type.startsWith("image/")) return "chatAttachmentUnsupported";
  return f.size > MAX_SRC ? "chatImageTooLarge" : null;
};
export const putBlossomBlob = async (p: {
  blossom: BlossomServer;
  body: ArrayBuffer;
  contentType: string;
  hash: string;
  secretKey: LSTR.NostrSecretKey;
  proxyHeaders?: Record<string, string>;
  directHeaders?: Record<string, string>;
}): Promise<{ sha256: string; url: string }> => {
  const base = p.blossom.url.replace(/\/+$/, "");
  const headers: Record<string, string> = {
    Authorization: LSTR.makeBlossomUploadAuthHeader(
      { sha256: p.hash, serverDomain: new URL(base).hostname.toLowerCase() },
      p.secretKey,
      LSTR.UnixSeconds.make(nowSeconds()),
    ),
    "Content-Type": p.contentType,
    ...p.directHeaders,
  };
  let res: Response;
  try {
    res = await fetch(`${base}/upload`, {
      method: "PUT",
      headers,
      body: p.body,
    });
  } catch (e) {
    const proxy = p.blossom.proxyUrl();
    if (proxy === null) throw e;
    const h = { ...headers, "X-SHA-256": p.hash, ...p.proxyHeaders };
    res = await fetch(proxy, { method: "PUT", headers: h, body: p.body });
  }
  if (!res.ok) throw new Error(`upload-failed:${res.status}`);
  const j: unknown = await res.json();
  const url = isRecord(j) ? ne(j.url) : null;
  const sha256 = isRecord(j) ? ne(j.sha256) : null;
  if (!url || !sha256) throw new Error("upload-invalid-response");
  if (sha256.toLowerCase() !== p.hash) throw new Error("upload-hash-mismatch");
  return { sha256, url };
};
const prepare = async <F extends PickedFile>(
  file: F,
  decode: (f: F) => Promise<DecodedImage>,
) => {
  if (isPdf(file)) {
    if (file.size > MAX_OUT) throw new Error("chat-file-too-large");
    const fn = file.name.trim();
    return {
      bytes: new Uint8Array(await file.arrayBuffer()),
      fileType: PM.PDF_FILE_TYPE,
      ...(fn ? { fileName: fn } : {}),
    };
  }
  if (!file.type.startsWith("image/"))
    throw new Error("chat-image-unsupported");
  if (file.size > MAX_SRC) throw new Error("chat-image-too-large");
  const img = await decode(file);
  for (
    let side = 1280, q = 0.8;
    side >= 480;
    side = Math.floor(side * 0.8), q = Math.max(0.62, q - 0.06)
  ) {
    const s = Math.min(1, side / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * s));
    const height = Math.max(1, Math.round(img.height * s));
    const jpeg = await img.toJpeg(width, height, q);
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
  <F extends PickedFile>(cfg: {
    readonly decodeImage: (f: F) => Promise<DecodedImage>;
    readonly blossom: BlossomServer;
  }) =>
  async (
    file: F,
    auth: { privateKey: Uint8Array },
  ): Promise<LSTR.PrivateImage> => {
    const src = await prepare(file, cfg.decodeImage);
    const key = crypto.getRandomValues(new Uint8Array(32));
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const ck = await crypto.subtle.importKey(
      "raw",
      PM.copyToArrayBuffer(key),
      { name: "AES-GCM" },
      false,
      ["encrypt"],
    );
    const buf = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: PM.copyToArrayBuffer(nonce) },
      ck,
      PM.copyToArrayBuffer(src.bytes),
    );
    const stored = enc.encode(encodeBase64Url(new Uint8Array(buf)));
    const sha = PM.sha256Hex(stored);
    if (!isSec(auth.privateKey)) throw new Error("chat-image-auth-failed");
    const { url } = await putBlossomBlob({
      blossom: cfg.blossom,
      body: PM.copyToArrayBuffer(stored),
      contentType: "text/plain;charset=UTF-8",
      hash: sha,
      secretKey: auth.privateKey,
    });
    return new LSTR.PrivateImage({
      encryptedSha256: sha,
      encryptedSize: stored.byteLength,
      encryptionAlgorithm: "aes-gcm",
      fileType: src.fileType,
      key: bytesToHex(key),
      nonce: bytesToHex(nonce),
      originalSha256: PM.sha256Hex(src.bytes),
      storageEncoding: "base64",
      url,
      ...("width" in src ? { width: src.width, height: src.height } : {}),
      ...("fileName" in src && src.fileName !== undefined
        ? { fileName: src.fileName }
        : {}),
    });
  };
