import { encodeNsec, NostrSecretKey } from "@linky-fit/linkstr";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeProfilePictureUpload } from "./profilePicture";

const log = vi.hoisted(() => vi.fn());
vi.mock("../inspector/appLog", () => ({
  reportAppLog: log,
}));

const bytes = new TextEncoder().encode("avatar");
const hash = bytesToHex(sha256(bytes));
const preview = "data:image/jpeg;base64,YXZhdGFy";
const url = `https://blossom.primal.net/${hash}.jpg`;
const nsec = encodeNsec(NostrSecretKey.make(new Uint8Array(32).fill(1)));
const fetchMock = vi.fn<typeof fetch>();
const prepareProfilePicture = makeProfilePictureUpload({
  url: "https://blossom.primal.net",
  proxyUrl: () => "/api/blossom-upload",
});
const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockResolvedValue(response({ sha256: hash, url }));
});
afterEach(() => vi.unstubAllGlobals());

describe("public profile photo upload", () => {
  it("uploads the actual image bytes and only returns the verified public URL", async () => {
    expect(await prepareProfilePicture(preview, nsec)).toBe(url);
    const [target, request] = fetchMock.mock.calls[0]!;
    expect(target).toBe("https://blossom.primal.net/upload");
    expect(request?.method).toBe("PUT");
    expect(await new Response(request?.body).text()).toBe("avatar");
    const headers = new Headers(request?.headers);
    expect(headers.get("Content-Type")).toBe("image/jpeg");
    expect(headers.get("X-SHA-256")).toBe(hash);
    expect(headers.get("Authorization")).toMatch(/^Nostr /);
    expect(JSON.stringify(log.mock.calls)).not.toContain(nsec);
    expect(JSON.stringify(log.mock.calls)).not.toContain(
      headers.get("Authorization"),
    );
  });

  it.each([
    { sha256: "0".repeat(64), url },
    { sha256: hash, url: "http://example.com/photo.jpg" },
  ])("rejects invalid upload descriptors: %j", async (descriptor) => {
    fetchMock.mockResolvedValueOnce(response(descriptor));
    await expect(prepareProfilePicture(preview, nsec)).rejects.toThrow();
  });

  it("refuses an svg local picture", async () => {
    await expect(
      prepareProfilePicture("data:image/svg+xml;base64,YXZhdGFy", nsec),
    ).rejects.toThrow("profile-picture-invalid");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not upload without a valid identity", async () => {
    await expect(prepareProfilePicture(preview, "invalid")).rejects.toThrow(
      "profile-picture-auth-failed",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
