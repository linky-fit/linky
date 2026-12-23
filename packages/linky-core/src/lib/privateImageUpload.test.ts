import { afterEach, describe, expect, it, vi } from "vitest";
import { decryptPrivateImageMessage, sha256Hex } from "./privateImageMessage";
import { makePrivateFileUpload } from "./privateImageUpload";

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

  const pdf = picked(new Uint8Array(10), "plan.pdf", "application/pdf");
  const uploadWith = (decodeError = "image-load-failed") =>
    makePrivateFileUpload({
      decodeImage: () => Promise.reject(new Error(decodeError)),
      blossom: { url: "https://blossom.test", proxyUrl: () => null },
    });

  it("says a file it cannot open is unreadable, and uploads nothing", async () => {
    const fetchMock = blossom(new Map());
    const failure = await uploadWith()(
      picked(new Uint8Array(10), "photo.heic", "image/heic"),
      { privateKey: secretKey },
    ).catch((error: unknown) => error);

    expect(failure).toMatchObject({
      key: "chatAttachmentUnreadable",
      message: "image-load-failed",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["offline", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["refused", async () => new Response(null, { status: 503 })],
  ])("says the upload failed when the server is %s", async (_, answer) => {
    vi.stubGlobal("fetch", vi.fn(answer));

    await expect(
      uploadWith()(pdf, { privateKey: secretKey }),
    ).rejects.toMatchObject({ key: "chatAttachmentUploadFailed" });
  });

  it("keeps the reason a file is too large", async () => {
    await expect(
      uploadWith()(
        { ...pdf, size: 3 * 1024 * 1024 },
        { privateKey: secretKey },
      ),
    ).rejects.toMatchObject({ key: "chatPdfTooLarge" });
  });
});
