import { encodeNsec } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr-react/testing";
import type { PrivateImageSource } from "@linky-fit/linky-core/lib/privateImageMessage";
import { sessionAtom } from "@linky-fit/linky-core/state/session/session";
import {
  makeTestAppRegistry,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import { describe, expect, it, vi } from "vitest";

const { decrypted } = vi.hoisted(() => ({
  decrypted: vi.fn(async () => "data:image/jpeg;base64,AA"),
}));

vi.mock("@linky-fit/linky-core/lib/privateImageMessage", () => ({
  decryptPrivateImageDataUri: decrypted,
}));
import {
  decryptedImagesAtom,
  makeDecryptedImageCache,
} from "./decryptedImages";

const photo = (id: string): PrivateImageSource => ({
  url: `https://blossom.example/${id}`,
  encryptedSha256: id.padEnd(64, "0"),
  encryptedSize: 100,
  fileType: "image/jpeg",
  key: "1".repeat(64),
  nonce: "2".repeat(24),
  originalSha256: "3".repeat(64),
  storageEncoding: "raw",
});

/** Decrypts only the reference `photo` builds, as the cold load's key and hash checks would. */
const fakeDecrypt = (bytes = 10) =>
  vi.fn(async (source: PrivateImageSource) => {
    const { key, nonce, originalSha256 } = photo(source.encryptedSha256);
    if (
      source.key !== key ||
      source.nonce !== nonce ||
      source.originalSha256 !== originalSha256
    )
      throw new Error("chat-image-original-hash-mismatch");
    return "x".repeat(bytes);
  });

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the decrypted image cache", () => {
  it("serves a cached photo only to the same whole reference", async () => {
    const decrypt = fakeDecrypt();
    const cache = makeDecryptedImageCache(decrypt, 1_000);
    const good = photo("a");
    await cache.load(good);
    await cache.load(good);
    expect(decrypt).toHaveBeenCalledTimes(1);

    for (const wrong of [
      { ...good, key: "9".repeat(64) },
      { ...good, nonce: "9".repeat(24) },
      { ...good, originalSha256: "9".repeat(64) },
    ])
      await expect(cache.load(wrong)).rejects.toThrow();
    expect(decrypt).toHaveBeenCalledTimes(4);
  });

  it("keeps the most recently used photos within its byte bound", async () => {
    const decrypt = fakeDecrypt(400);
    const cache = makeDecryptedImageCache(decrypt, 1_000);
    for (const id of ["a", "b"]) await cache.load(photo(id));
    await cache.load(photo("a"));
    await cache.load(photo("c"));
    await settle();
    expect(decrypt).toHaveBeenCalledTimes(3);

    await cache.load(photo("a"));
    await cache.load(photo("c"));
    expect(decrypt).toHaveBeenCalledTimes(3);
    await cache.load(photo("b"));
    expect(decrypt).toHaveBeenCalledTimes(4);
  });

  it("drops the decrypted photos when the session's identity changes or signs out", async () => {
    const registry = makeTestAppRegistry({
      session: signedInSession({ nsec: encodeNsec(makeIdentity().secretKey) }),
    });
    const first = registry.get(decryptedImagesAtom);
    await first.load(photo("a"));
    expect(decrypted).toHaveBeenCalledTimes(1);

    registry.set(
      sessionAtom,
      signedInSession({ nsec: encodeNsec(makeIdentity().secretKey) }),
    );
    await first.load(photo("a"));
    expect(decrypted).toHaveBeenCalledTimes(2);
    const second = registry.get(decryptedImagesAtom);
    expect(second).not.toBe(first);
    await second.load(photo("a"));
    expect(decrypted).toHaveBeenCalledTimes(3);

    registry.set(sessionAtom, { _tag: "SignedOut" });
    await second.load(photo("a"));
    expect(decrypted).toHaveBeenCalledTimes(4);
  });

  it("caps concurrent cold decryptions so a burst of rows does not run all at once", async () => {
    let running = 0;
    let peak = 0;
    const resolvers: Array<() => void> = [];
    const decrypt = vi.fn(
      (source: PrivateImageSource) =>
        new Promise<string>((resolve) => {
          running += 1;
          peak = Math.max(peak, running);
          resolvers.push(() => {
            running -= 1;
            resolve(
              `data:image/jpeg;base64,${source.encryptedSha256.slice(0, 2)}`,
            );
          });
        }),
    );
    const cache = makeDecryptedImageCache(decrypt, 10_000, 2);
    const loads = ["a", "b", "c", "d", "e"].map((id) => cache.load(photo(id)));
    expect(peak).toBe(2);
    expect(decrypt).toHaveBeenCalledTimes(2);
    while (resolvers.length > 0 || decrypt.mock.calls.length < 5) {
      const next = resolvers.shift();
      if (next) next();
      await settle();
    }
    const results = await Promise.all(loads);
    expect(results).toHaveLength(5);
    expect(peak).toBe(2);
  });
});
