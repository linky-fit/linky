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
});
