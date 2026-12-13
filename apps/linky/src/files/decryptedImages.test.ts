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

describe("decrypted image cache", () => {
  it("matches exact reference and clears cache on identity switch or sign-out", async () => {
    const decrypt = vi.fn(async (s: PrivateImageSource) => {
      const ref = photo(s.encryptedSha256);
      if (
        s.key !== ref.key ||
        s.nonce !== ref.nonce ||
        s.originalSha256 !== ref.originalSha256
      )
        throw new Error("mismatch");
      return "x".repeat(10);
    });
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

    const reg = makeTestAppRegistry({
      session: signedInSession({ nsec: encodeNsec(makeIdentity().secretKey) }),
    });
    const first = reg.get(decryptedImagesAtom);
    await first.load(photo("a"));
    reg.set(
      sessionAtom,
      signedInSession({ nsec: encodeNsec(makeIdentity().secretKey) }),
    );
    await first.load(photo("a"));
    const second = reg.get(decryptedImagesAtom);
    expect(second).not.toBe(first);
    await second.load(photo("a"));
    reg.set(sessionAtom, { _tag: "SignedOut" });
    await second.load(photo("a"));
    expect(decrypted).toHaveBeenCalledTimes(4);
  });
});
