import { afterEach, describe, expect, it, vi } from "vitest";
import {
  chatAttachmentErrorKey,
  decryptPrivateImageMessage,
  sha256Hex,
} from "./privateImageMessage";
import {
  getChatAttachmentRejection,
  makePrivateFileUpload,
} from "./privateImageUpload";

describe("chat attachment size checks", () => {
  const fileOfSize = (bytes: number, name: string, type: string) =>
    new File([new Uint8Array(bytes)], name, { type });

  it("accepts a PDF up to 2 MB and rejects a larger one", () => {
    expect(
      getChatAttachmentRejection(
        fileOfSize(2 * 1024 * 1024, "a.pdf", "application/pdf"),
      ),
    ).toBeNull();
    expect(
      getChatAttachmentRejection(
        fileOfSize(2 * 1024 * 1024 + 1, "a.pdf", "application/pdf"),
      ),
    ).toBe("chatPdfTooLarge");
    expect(
      getChatAttachmentRejection(fileOfSize(1, "a.txt", "text/plain")),
    ).toBe("chatAttachmentUnsupported");
  });

  it("maps pipeline size errors to i18n keys", () => {
    expect(chatAttachmentErrorKey(new Error("chat-image-too-large"))).toBe(
      "chatImageTooLarge",
    );
    expect(chatAttachmentErrorKey(new Error("upload-failed:413"))).toBeNull();
  });
});

describe("the private file upload", () => {
  const secretKey = new Uint8Array(32).fill(7);
  const picked = (bytes: Uint8Array, name: string, type: string) => ({
    name,
    type,
    size: bytes.byteLength,
    arrayBuffer: async () => bytes.slice().buffer,
  });
  const blossom = (stored: Map<string, Uint8Array>) => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const kept = stored.get(url);
      if (init?.method !== "PUT" && kept) return new Response(kept);
      const body = new Uint8Array(await new Response(init?.body).arrayBuffer());
      const sha256 = sha256Hex(body);
      stored.set(`https://blossom.test/${sha256}`, body);
      return Response.json({ url: `https://blossom.test/${sha256}`, sha256 });
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };
  afterEach(() => vi.unstubAllGlobals());

  it("shrinks an image until its JPEG fits, and uploads only ciphertext that decrypts back to it", async () => {
    const stored = new Map<string, Uint8Array>();
    const fetchMock = blossom(stored);
    const tried: Array<[number, number, number]> = [];
    const jpegOf = (width: number) =>
      new Uint8Array(width > 1100 ? 3 * 1024 * 1024 : 1000).fill(width % 251);
    const upload = makePrivateFileUpload({
      decodeImage: async () => ({
        width: 4000,
        height: 3000,
        toJpeg: async (width, height, quality) => {
          tried.push([width, height, quality]);
          const bytes = jpegOf(width);
          return { size: bytes.byteLength, bytes: async () => bytes };
        },
      }),
      blossom: { url: "https://blossom.test", proxyUrl: () => null },
    });

    const image = await upload(
      picked(new Uint8Array(10), "holiday.png", "image/png"),
      { privateKey: secretKey },
    );

    expect(tried).toEqual([
      [1280, 960, 0.8],
      [1024, 768, 0.74],
    ]);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://blossom.test/upload",
    ]);
    expect(image).toMatchObject({ fileType: "image/jpeg", width: 1024 });
    expect(image.fileName).toBeUndefined();
    const decrypted = await decryptPrivateImageMessage(image);
    expect(new Uint8Array(await decrypted.arrayBuffer())).toEqual(jpegOf(1024));
    const uploaded = stored.get(image.url);
    expect(uploaded && sha256Hex(uploaded)).toBe(image.encryptedSha256);
    expect(uploaded?.includes(251)).toBe(false);
  });

  it("sends a PDF as it is, with its name, and never decodes it as an image", async () => {
    const stored = new Map<string, Uint8Array>();
    blossom(stored);
    const decodeImage = vi.fn();
    const pdf = new TextEncoder().encode("%PDF-1.4 smoke");
    const image = await makePrivateFileUpload({
      decodeImage,
      blossom: { url: "https://blossom.test", proxyUrl: () => null },
    })(picked(pdf, "invoice.pdf", "application/pdf"), {
      privateKey: secretKey,
    });

    expect(decodeImage).not.toHaveBeenCalled();
    expect(image).toMatchObject({
      fileType: "application/pdf",
      fileName: "invoice.pdf",
    });
    const decrypted = await decryptPrivateImageMessage(image);
    expect(new Uint8Array(await decrypted.arrayBuffer())).toEqual(pdf);
  });

  it("refuses an image whose JPEG never fits", async () => {
    blossom(new Map());
    const huge = new Uint8Array(3 * 1024 * 1024);
    const upload = makePrivateFileUpload({
      decodeImage: async () => ({
        width: 4000,
        height: 3000,
        toJpeg: async () => ({
          size: huge.byteLength,
          bytes: async () => huge,
        }),
      }),
      blossom: { url: "https://blossom.test", proxyUrl: () => null },
    });
    await expect(
      upload(picked(new Uint8Array(1), "a.png", "image/png"), {
        privateKey: secretKey,
      }),
    ).rejects.toThrow("chat-image-too-large");
  });
});
