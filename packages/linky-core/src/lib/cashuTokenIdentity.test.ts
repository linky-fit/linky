import * as nodeCrypto from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

// Recorded from Evolu 8.29's createIdFromString; stored transactions name tokens by these ids.
const vectors = [
  [
    "cashuBo2FteCJodHRwczovL21pbnQuZXhhbXBsZS5jb21hdWNzYXQ",
    "Ssrh4W1IPRLyfFchv-6ThA",
  ],
  ["", "47DEQpj8HBSa-_TImW-5JA"],
  ["žluťoučký kůň 🐎", "H3GGaqpy9W6B4i8WaLsklQ"],
  ["a\uD800b\uDC00", "pJSsDNk-IRhNU2UtjyoszQ"],
  ["x".repeat(100_000), "1p5omIFXgzJyMFqvIfRTyA"],
] as const;

it.each([
  ["Evolu's hash", globalThis.crypto],
  ["a native createHash", nodeCrypto],
])("keeps the ids of stored tokens through %s", async (_, crypto) => {
  vi.stubGlobal("crypto", crypto);
  vi.resetModules();
  const { createCashuTokenId } = await import("./cashuTokenIdentity");
  for (const [token, id] of vectors) expect(createCashuTokenId(token)).toBe(id);
});
