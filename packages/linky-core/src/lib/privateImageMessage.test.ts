import { bytesToHex } from "@noble/hashes/utils.js";
import { describe, expect, it, vi } from "vitest";
import {
  decryptPrivateImageDataUri,
  parsePrivateImageMessage,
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

  it("persists only verified ciphertext and checks it again before reuse", async () => {
    const { encrypted, payload } = await upload();
    const fetch = vi.fn(async () => new Response(encrypted));
    vi.stubGlobal("fetch", fetch);
    const entries = new Map<string, Uint8Array>();
    const cache = {
      read: async (hash: string) => entries.get(hash),
      write: async (hash: string, bytes: Uint8Array) => {
        entries.set(hash, bytes);
      },
    };
    try {
      const first = await decryptPrivateImageDataUri(payload, cache);
      expect(entries).toEqual(new Map([[payload.encryptedSha256, encrypted]]));
      expect(await decryptPrivateImageDataUri(payload, cache)).toBe(first);
      expect(fetch).toHaveBeenCalledOnce();
      await expect(
        decryptPrivateImageDataUri(
          { ...payload, originalSha256: "0".repeat(64) },
          cache,
        ),
      ).rejects.toThrow("chat-image-original-hash-mismatch");
      entries.set(payload.encryptedSha256, new Uint8Array(encrypted.length));
      expect(await decryptPrivateImageDataUri(payload, cache)).toBe(first);
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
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
});
