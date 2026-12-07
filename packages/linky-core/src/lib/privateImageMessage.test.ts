import { bytesToHex } from "@noble/hashes/utils.js";
import { describe, expect, it, vi } from "vitest";
import {
  decodeBase64UrlFast,
  decryptPrivateImageDataUri,
  encodeBase64Fast,
  isPrivatePdfPayload,
  parsePrivateImageMessage,
  privateImagePreviewText,
  serializePrivateImageMessage,
  sha256Hex,
  type PrivateImageMessagePayload,
} from "./privateImageMessage";

const base: PrivateImageMessagePayload = {
  encryptedSha256: "3".repeat(64),
  encryptedSize: 1024,
  encryptionAlgorithm: "aes-gcm",
  fileType: "image/jpeg",
  height: 480,
  key: "1".repeat(64),
  nonce: "2".repeat(24),
  originalSha256: "4".repeat(64),
  storageEncoding: "base64",
  type: "linky.private_image.v1",
  url: "https://blossom.example/blob",
  width: 640,
};

describe("privateImageMessage compact format", () => {
  it("roundtrips an image with dimensions", () => {
    expect(
      parsePrivateImageMessage(serializePrivateImageMessage(base)),
    ).toEqual(base);
  });

  it("roundtrips a PDF without dimensions and with its file name", () => {
    const pdf: PrivateImageMessagePayload = {
      encryptedSha256: base.encryptedSha256,
      encryptedSize: base.encryptedSize,
      encryptionAlgorithm: "aes-gcm",
      fileName: "invoice.pdf",
      fileType: "application/pdf",
      key: base.key,
      nonce: base.nonce,
      originalSha256: base.originalSha256,
      storageEncoding: "base64",
      type: "linky.private_image.v1",
      url: base.url,
    };
    const parsed = parsePrivateImageMessage(serializePrivateImageMessage(pdf));

    expect(parsed).toEqual(pdf);
    expect(parsed && isPrivatePdfPayload(parsed)).toBe(true);
    expect(privateImagePreviewText((key) => key, pdf)).toBe("chatPdfMessage");
    expect(privateImagePreviewText((key) => key, base)).toBe(
      "chatImageMessage",
    );
  });

  it("rejects half-specified dimensions", () => {
    const encoded = serializePrivateImageMessage(base).replace(
      /^linky:image:v1:/,
      "",
    );
    const json: unknown = JSON.parse(
      atob(encoded.replace(/-/g, "+").replace(/_/g, "/")),
    );
    if (typeof json !== "object" || json === null || !("h" in json)) {
      throw new Error("expected compact payload with h");
    }
    const withoutHeight = Object.fromEntries(
      Object.entries(json).filter(([key]) => key !== "h"),
    );
    expect(parsePrivateImageMessage(JSON.stringify(withoutHeight))).toBeNull();
  });
});

describe("privateImageMessage legacy JSON format", () => {
  it("parses whitespace-padded legacy JSON and rejects plain text", () => {
    expect(parsePrivateImageMessage(`\n  ${JSON.stringify(base)}  \n`)).toEqual(
      base,
    );
    expect(parsePrivateImageMessage("hello there")).toBeNull();
    expect(parsePrivateImageMessage(`[${JSON.stringify(base)}]`)).toBeNull();
  });
});

describe("decryptPrivateImageDataUri", () => {
  const original = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);

  /** An upload of `original` as the wallet makes it, served by a stubbed fetch. */
  const upload = async () => {
    const key = crypto.getRandomValues(new Uint8Array(32));
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      key,
      { name: "AES-GCM" },
      false,
      ["encrypt"],
    );
    const encrypted = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: nonce },
        cryptoKey,
        original,
      ),
    );
    const payload = {
      encryptedSha256: sha256Hex(encrypted),
      encryptedSize: encrypted.byteLength,
      fileType: "image/png",
      key: bytesToHex(key),
      nonce: bytesToHex(nonce),
      originalSha256: sha256Hex(original),
      storageEncoding: "raw" as const,
      url: "https://blossom.example/blob",
    };
    return { encrypted, payload };
  };

  it("decrypts the upload into a data URI of its file type", async () => {
    const { encrypted, payload } = await upload();
    vi.stubGlobal("fetch", async () => new Response(encrypted));
    expect(await decryptPrivateImageDataUri(payload)).toBe(
      `data:image/png;base64,${Buffer.from(original).toString("base64")}`,
    );
    vi.unstubAllGlobals();
  });

  it("refuses a download whose hash differs", async () => {
    const { encrypted, payload } = await upload();
    vi.stubGlobal("fetch", async () => new Response(encrypted));
    await expect(
      decryptPrivateImageDataUri({
        ...payload,
        encryptedSha256: "0".repeat(64),
      }),
    ).rejects.toThrow("chat-image-hash-mismatch");
    vi.unstubAllGlobals();
  });

  it("uses native quick-base64 globals when installed and matches fallback byte-for-byte", () => {
    const sample = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    const fallbackEncoded = encodeBase64Fast(sample);
    const nativeEncode = vi.fn((buffer: ArrayBuffer) =>
      Buffer.from(new Uint8Array(buffer)).toString("base64"),
    );
    const nativeDecode = vi.fn((encoded: string) => {
      const buf = Buffer.from(encoded, "base64");
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    });
    vi.stubGlobal("base64FromArrayBuffer", nativeEncode);
    vi.stubGlobal("base64ToArrayBuffer", nativeDecode);
    try {
      expect(encodeBase64Fast(sample)).toBe(fallbackEncoded);
      expect(nativeEncode).toHaveBeenCalledTimes(1);
      const urlEncoded = fallbackEncoded
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
      expect(decodeBase64UrlFast(urlEncoded)).toEqual(sample);
      expect(nativeDecode).toHaveBeenCalledTimes(1);
      expect(decodeBase64UrlFast("not valid!base64")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
