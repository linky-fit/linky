import { bytesToHex } from "@noble/hashes/utils.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sanitizeExportFileName } from "./privateFileName";
import {
  decryptPrivateImageDataUri,
  decryptPrivateImageMessage,
  parsePrivateImageMessage,
  serializePrivateImageMessage,
  sha256Hex,
  type PrivateImageMessagePayload,
} from "./privateImageMessage";
import { makePrivateFileUpload } from "./privateImageUpload";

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

afterEach(() => vi.unstubAllGlobals());

describe("privateImage", () => {
  it("parses compact and legacy JSON payloads and rejects invalid text", () => {
    expect(
      parsePrivateImageMessage(serializePrivateImageMessage(base)),
    ).toEqual(base);
    expect(parsePrivateImageMessage(`\n  ${JSON.stringify(base)}  \n`)).toEqual(
      base,
    );
    expect(parsePrivateImageMessage("hello there")).toBeNull();
    expect(parsePrivateImageMessage(`[${JSON.stringify(base)}]`)).toBeNull();
  });

  it("decrypts to data URI and rejects tampered hash", async () => {
    const orig = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    const key = crypto.getRandomValues(new Uint8Array(32));
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const ck = await crypto.subtle.importKey(
      "raw",
      key,
      { name: "AES-GCM" },
      false,
      ["encrypt"],
    );
    const enc = new Uint8Array(
      await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, ck, orig),
    );
    const payload = {
      encryptedSha256: sha256Hex(enc),
      encryptedSize: enc.byteLength,
      fileType: "image/png",
      key: bytesToHex(key),
      nonce: bytesToHex(nonce),
      originalSha256: sha256Hex(orig),
      storageEncoding: "raw" as const,
      url: "https://blossom.example/blob",
    };
    vi.stubGlobal("fetch", async () => new Response(enc));
    expect(await decryptPrivateImageDataUri(payload)).toBe(
      `data:image/png;base64,${Buffer.from(orig).toString("base64")}`,
    );
    await expect(
      decryptPrivateImageDataUri({
        ...payload,
        encryptedSha256: "0".repeat(64),
      }),
    ).rejects.toThrow("chat-image-hash-mismatch");
  });

  it("resizes images, uploads ciphertext, decrypts back, and sanitizes export names", async () => {
    const stored = new Map<string, Uint8Array>();
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const kept = stored.get(url);
      if (init?.method !== "PUT" && kept) return new Response(kept);
      const body = new Uint8Array(await new Response(init?.body).arrayBuffer());
      const sha = sha256Hex(body);
      stored.set(`https://blossom.test/${sha}`, body);
      return Response.json({ url: `https://blossom.test/${sha}`, sha256: sha });
    });
    vi.stubGlobal("fetch", fetchMock);
    const tried: Array<[number, number, number]> = [];
    const jpegOf = (w: number) =>
      new Uint8Array(w > 1100 ? 3 * 1024 * 1024 : 1000).fill(w % 251);
    const upload = makePrivateFileUpload({
      decodeImage: async () => ({
        width: 4000,
        height: 3000,
        toJpeg: async (w, h, q) => {
          tried.push([w, h, q]);
          const b = jpegOf(w);
          return { size: b.byteLength, bytes: async () => b };
        },
      }),
      blossom: { url: "https://blossom.test", proxyUrl: () => null },
    });
    const img = await upload(
      {
        name: "holiday.png",
        type: "image/png",
        size: 10,
        arrayBuffer: async () => new ArrayBuffer(10),
      },
      { privateKey: new Uint8Array(32).fill(7) },
    );
    expect(tried).toEqual([
      [1280, 960, 0.8],
      [1024, 768, 0.74],
    ]);
    expect(fetchMock.mock.calls.map(([u]) => u)).toEqual([
      "https://blossom.test/upload",
    ]);
    expect(img).toMatchObject({ fileType: "image/jpeg", width: 1024 });
    expect(img.fileName).toBeUndefined();
    expect(
      new Uint8Array(
        await (await decryptPrivateImageMessage(img)).arrayBuffer(),
      ),
    ).toEqual(jpegOf(1024));
    const up = stored.get(img.url);
    expect(up && sha256Hex(up)).toBe(img.encryptedSha256);
    expect(up?.includes(251)).toBe(false);

    expect(sanitizeExportFileName("invoice.html", "pdf")).toBe("invoice.pdf");
    expect(sanitizeExportFileName("Invoice 2026.PDF", "pdf")).toBe(
      "Invoice 2026.pdf",
    );
    expect(sanitizeExportFileName("C:\\dir\\a<b>.pdf", "pdf")).toBe("ab.pdf");
    expect(sanitizeExportFileName("..\u0000", "pdf")).toBeNull();
    expect(sanitizeExportFileName(`${"x".repeat(200)}.pdf`, "pdf")).toBe(
      `${"x".repeat(116)}.pdf`,
    );
  });
});
