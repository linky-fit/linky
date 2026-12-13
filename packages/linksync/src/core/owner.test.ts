import { deriveShardOwner as evoluDerive } from "@evolu/common";
import { hmac } from "@noble/hashes/hmac.js";
import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appOwnerFromMnemonic, deriveShardOwner } from "./db";

vi.mock("@noble/hashes/hmac.js", async (orig) => {
  const n = await orig<typeof import("@noble/hashes/hmac.js")>();
  return { ...n, hmac: vi.fn(n.hmac) };
});

const appOwner = appOwnerFromMnemonic(
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
)!;
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const keysOf = (p: ReadonlyArray<string | number>) => {
  const o = deriveShardOwner(appOwner, p);
  return [o.type, o.id, hex(o.encryptionKey), hex(o.writeKey)];
};

const vectors = [
  "identity,0,lvQXvQESRYXDpGcWoQLcHg,3c0ce4c257623b353b8b252865b7945fff6fbd874cea0ecbb7dace51deee89a6,82e30ee3275fb43d3d46968d85a7211f",
  "contacts,0,U8nBifxlwymuZ6t5CaRL1Q,3da3dc90f42ae2b8d77d8c40861106aee08f9ecf5c1c9fc8264c2fa19b5aab79,db34171fd2b95f437e2f29e15e381565",
  "messages,3,OffNWTQMrrxlAub9LgYiXw,d99851dfe8e5e88930c2dec6f36688adb8365ecbf25d4743f92301d362e31778,836af30d1479259c572788f661048788",
  "cashu,0,7TJLbnVFUaFR36EFd72tGQ,98ea9de73a966b6c4ce5288b0ef60c24180db19a557687381e28fce9c92f3a0b,f431d6cff89aaaa95f99aa6c864b8d97",
  "cashu,39,h07zBzvVjrC63frx4zObKg,2c3543766150fab99f17d191b08cf206418d5a78e0e15d1d672432b07d678635,3f9693ffebcb1edde4b22cb02361e141",
  "transactions,12,xlpzTmMq2tl_PyLMOIL-rQ,66fae63188d52e165949f44494c07749e47cf6e00facd4be05811f79a5fa6c5b,260a1e863eba91d0e02c0960893323ab",
  "onchain,1000,8SKGObMiBudHIMgDuYOtaA,ba9621c5312ae4494729e12c1cd1574df6d6ecd7c91c4e9f32032c138565e9b5,f3df094ab0ec238070b8090229eaa73b",
].map((row) => {
  const [s, i, id, enc, wk] = row.split(",");
  return [[s!, Number(i)], id!, enc!, wk!] as const;
});
const paths = ["identity", "contacts", "messages", "cashu", "ü/ščř"].flatMap(
  (s) => [0, 1, 9, 10, 255].map((i) => [s, i] as const),
);

describe("deriveShardOwner", () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each(vectors)("derives pinned owner of %j", (path, id, enc, wk) => {
    expect(keysOf(path)).toEqual(["ShardOwner", id, enc, wk]);
  });
  it("matches Evolu and native createHmac", () => {
    for (const p of paths)
      expect(deriveShardOwner(appOwner, p)).toEqual(evoluDerive(appOwner, p));
    const all = [...vectors.map((v) => v[0]), ...paths];
    const noble = all.map(keysOf);
    const native = vi.fn(createHmac);
    vi.stubGlobal("crypto", { createHmac: native });
    vi.mocked(hmac).mockClear();
    expect(all.map(keysOf)).toEqual(noble);
    expect(native).toHaveBeenCalledTimes(8 * all.length);
    expect(hmac).not.toHaveBeenCalled();
  });
});
