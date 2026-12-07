import { deriveKeysetId, Mint, Wallet } from "@cashu/cashu-ts";
import type { GetInfoResponse, MintKeys, MintKeyset } from "@cashu/cashu-ts";
import { loadWallet } from "./loadWallet";

const mintUrl = "https://mint.example";
const keys = {
  "1": "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798",
};
const otherKeys = {
  "1": "02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5",
};
const info: GetInfoResponse = {
  name: "Test mint",
  pubkey: keys["1"],
  version: "test",
  contact: [],
  nuts: {
    "4": { methods: [], disabled: false },
    "5": { methods: [], disabled: false },
  },
};

const keyset = (versionByte: number): MintKeyset => ({
  id: deriveKeysetId(keys, { versionByte }),
  active: true,
  unit: "sat",
  input_fee_ppk: 0,
});

const serveMint = (metadata: MintKeyset[], servedKeys: MintKeys[]) => {
  vi.spyOn(Mint.prototype, "getInfo").mockResolvedValue(info);
  vi.spyOn(Mint.prototype, "getKeySets").mockResolvedValue({
    keysets: metadata,
  });
  return vi.spyOn(Mint.prototype, "getKeys").mockResolvedValue({
    keysets: servedKeys,
  });
};

const load = () => loadWallet({ Mint, Wallet, mintUrl, unit: " sat " });

afterEach(() => vi.restoreAllMocks());

describe("loadWallet", () => {
  it("loads verified mint keys", async () => {
    const metadata = keyset(1);
    serveMint([metadata], [{ ...metadata, keys }]);

    const wallet = await load();

    expect(wallet.keysetId).toBe(metadata.id);
    expect(wallet.unit).toBe("sat");
    expect(wallet.getKeyset().keys).toEqual(keys);
    expect(wallet.getMintInfo().name).toBe(info.name);
  });

  it("cannot use substituted keys, and never falls back to the cache", async () => {
    const metadata = keyset(1);
    serveMint([metadata], [{ ...metadata, keys: otherKeys }]);
    const primeFromCache = vi.spyOn(Wallet.prototype, "loadMintFromCache");

    const wallet = await load();
    expect(() => wallet.getKeyset()).toThrow();
    await expect(wallet.keyChain.ensureKeysetKeys(metadata.id)).rejects.toThrow(
      "Keyset verification failed",
    );
    expect(wallet.keyChain.getKeyset(metadata.id).hasKeys).toBe(false);
    expect(primeFromCache).not.toHaveBeenCalled();
  });

  it("verifies inactive keysets when loading their keys for old proofs", async () => {
    const active = keyset(1);
    const inactive = { ...keyset(0), active: false };
    const getKeys = serveMint([active, inactive], [{ ...active, keys }]);
    const wallet = await load();
    getKeys.mockResolvedValue({ keysets: [{ ...inactive, keys: otherKeys }] });

    await expect(wallet.keyChain.ensureKeysetKeys(inactive.id)).rejects.toThrow(
      "Keyset verification failed",
    );
    expect(wallet.keyChain.getKeyset(inactive.id).hasKeys).toBe(false);

    getKeys.mockResolvedValue({ keysets: [{ ...inactive, keys }] });
    const restored = await wallet.keyChain.ensureKeysetKeys(inactive.id);
    expect(restored.keys).toEqual(keys);
    expect(restored.verify()).toBe(true);
  });

  it("preserves large integers via cashu-ts JSONInt parsing", async () => {
    const metadata = keyset(1);
    const infoJson = JSON.stringify({
      ...info,
      nuts: {
        "4": {
          methods: [{ method: "bolt11", unit: "sat", max_amount: "__MAX__" }],
          disabled: false,
        },
        "5": { methods: [], disabled: false },
      },
    }).replace('"__MAX__"', "9007199254740993");
    const responses: Record<string, string> = {
      "/v1/info": infoJson,
      "/v1/keysets": JSON.stringify({ keysets: [metadata] }),
      "/v1/keys": JSON.stringify({ keysets: [{ ...metadata, keys }] }),
    };
    vi.stubGlobal("fetch", (input: Parameters<typeof fetch>[0]) => {
      const url = input instanceof Request ? input.url : String(input);
      const body = responses[new URL(url).pathname];
      return Promise.resolve(
        new Response(body ?? "null", {
          status: body === undefined ? 404 : 200,
          headers: { "content-type": "application/json" },
        }),
      );
    });
    try {
      const wallet = await load();
      const nut4 = wallet.getMintInfo().cache.nuts["4"];
      expect(nut4?.methods[0]?.max_amount).toBe(9007199254740993n);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
