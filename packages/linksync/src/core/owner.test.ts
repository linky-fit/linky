import { deriveShardOwner as evoluDeriveShardOwner } from "@evolu/common";
import { hmac } from "@noble/hashes/hmac.js";
import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appOwnerFromMnemonic, deriveShardOwner } from "./owner";

vi.mock("@noble/hashes/hmac.js", async (importOriginal) => {
  const noble = await importOriginal<typeof import("@noble/hashes/hmac.js")>();
  return { ...noble, hmac: vi.fn(noble.hmac) };
});

const appOwner = appOwnerFromMnemonic(
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
);
if (appOwner === null) throw new Error("invalid test mnemonic");

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const keysOf = (path: ReadonlyArray<string | number>) => {
  const owner = deriveShardOwner(appOwner, path);
  return {
    type: owner.type,
    id: owner.id,
    encryptionKey: hex(owner.encryptionKey),
    writeKey: hex(owner.writeKey),
  };
};

// Recorded from Evolu 8.29's deriveShardOwner; every release derives these.
const vectors = [
  {
    path: ["identity", 0],
    id: "lvQXvQESRYXDpGcWoQLcHg",
    encryptionKey:
      "3c0ce4c257623b353b8b252865b7945fff6fbd874cea0ecbb7dace51deee89a6",
    writeKey: "82e30ee3275fb43d3d46968d85a7211f",
  },
  {
    path: ["contacts", 0],
    id: "U8nBifxlwymuZ6t5CaRL1Q",
    encryptionKey:
      "3da3dc90f42ae2b8d77d8c40861106aee08f9ecf5c1c9fc8264c2fa19b5aab79",
    writeKey: "db34171fd2b95f437e2f29e15e381565",
  },
  {
    path: ["messages", 3],
    id: "OffNWTQMrrxlAub9LgYiXw",
    encryptionKey:
      "d99851dfe8e5e88930c2dec6f36688adb8365ecbf25d4743f92301d362e31778",
    writeKey: "836af30d1479259c572788f661048788",
  },
  {
    path: ["cashu", 0],
    id: "7TJLbnVFUaFR36EFd72tGQ",
    encryptionKey:
      "98ea9de73a966b6c4ce5288b0ef60c24180db19a557687381e28fce9c92f3a0b",
    writeKey: "f431d6cff89aaaa95f99aa6c864b8d97",
  },
  {
    path: ["cashu", 39],
    id: "h07zBzvVjrC63frx4zObKg",
    encryptionKey:
      "2c3543766150fab99f17d191b08cf206418d5a78e0e15d1d672432b07d678635",
    writeKey: "3f9693ffebcb1edde4b22cb02361e141",
  },
  {
    path: ["transactions", 12],
    id: "xlpzTmMq2tl_PyLMOIL-rQ",
    encryptionKey:
      "66fae63188d52e165949f44494c07749e47cf6e00facd4be05811f79a5fa6c5b",
    writeKey: "260a1e863eba91d0e02c0960893323ab",
  },
  {
    path: ["onchain", 1000],
    id: "8SKGObMiBudHIMgDuYOtaA",
    encryptionKey:
      "ba9621c5312ae4494729e12c1cd1574df6d6ecd7c91c4e9f32032c138565e9b5",
    writeKey: "f3df094ab0ec238070b8090229eaa73b",
  },
] as const;

const paths = ["identity", "contacts", "messages", "cashu", "ü/ščř"].flatMap(
  (scope) => [0, 1, 9, 10, 255].map((index) => [scope, index] as const),
);

describe("deriveShardOwner", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(vectors)("derives the pinned owner of $path", (vector) => {
    expect(keysOf(vector.path)).toEqual({
      type: "ShardOwner",
      id: vector.id,
      encryptionKey: vector.encryptionKey,
      writeKey: vector.writeKey,
    });
  });

  it("derives what Evolu derives", () => {
    for (const path of paths)
      expect(deriveShardOwner(appOwner, path)).toEqual(
        evoluDeriveShardOwner(appOwner, path),
      );
  });

  it("derives the same owners through a native createHmac", () => {
    const allPaths = [...vectors.map((v) => v.path), ...paths];
    const noble = allPaths.map(keysOf);
    const nativeHmac = vi.fn(createHmac);
    vi.stubGlobal("crypto", { createHmac: nativeHmac });
    vi.mocked(hmac).mockClear();
    expect(allPaths.map(keysOf)).toEqual(noble);
    expect(nativeHmac).toHaveBeenCalledTimes(8 * allPaths.length);
    expect(hmac).not.toHaveBeenCalled();
  });
});
