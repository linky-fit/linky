import * as nodeCrypto from "node:crypto";
import {
  Amount,
  CheckStateEnum,
  createBlindSignature,
  createDLEQProof,
  createNewMintKeys,
  deriveKeysetId,
  getEncodedToken,
  Mint,
  pointFromHex,
  serializeMintKeys,
  stripDleq,
  sumProofs,
  Wallet,
} from "@cashu/cashu-ts";
import type {
  GetInfoResponse,
  MintKeys,
  MintKeyset,
  Proof,
  SerializedBlindedSignature,
} from "@cashu/cashu-ts";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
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

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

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

  describe("the signatures of a swap", () => {
    const mintKeys = createNewMintKeys(4, undefined, { versionByte: 0 });
    const signing: MintKeyset = { ...keyset(0), id: mintKeys.keysetId };
    const input: Proof = {
      id: signing.id,
      amount: Amount.from(8),
      secret: "input",
      C: keys["1"],
    };
    type Tamper = (
      signature: SerializedBlindedSignature,
      index: number,
    ) => SerializedBlindedSignature;

    /** Swaps 8 sat into 5 to send and 3 to keep, against a mint that signs. */
    const swapWith = async (crypto: object, tamper: Tamper) => {
      vi.stubGlobal("crypto", crypto);
      serveMint(
        [signing],
        [{ ...signing, keys: serializeMintKeys(mintKeys.pubKeys) }],
      );
      vi.spyOn(Mint.prototype, "swap").mockImplementation(({ outputs }) =>
        Promise.resolve({
          signatures: outputs.map(({ amount, B_, id }, index) => {
            const key = mintKeys.privKeys[amount.toString()]!;
            const point = pointFromHex(B_);
            const { s, e } = createDLEQProof(point, key);
            const C_ = createBlindSignature(point, key, id).C_.toHex(true);
            const dleq = { s: bytesToHex(s), e: bytesToHex(e) };
            return tamper({ id, amount, C_, dleq }, index);
          }),
        }),
      );
      const wallet = await loadWallet({
        Mint,
        Wallet,
        mintUrl,
        bip39seed: new Uint8Array(64).fill(7),
      });
      const preview = await wallet.prepareSwapToSend(5, [input], undefined, {
        send: { type: "deterministic", counter: 0 },
        keep: { type: "deterministic", counter: 64 },
      });
      return wallet.completeSwap(preview);
    };

    /** OpenSSL whose shared secrets go through `alter` from the 6th one on. */
    const failingMidway = (alter: (secret: Uint8Array) => Uint8Array) => {
      let calls = 0;
      return {
        ...nodeCrypto,
        createECDH: (curve: string) => {
          const ecdh = nodeCrypto.createECDH(curve);
          return {
            setPrivateKey: (key: Uint8Array) => ecdh.setPrivateKey(key),
            getPublicKey: () => ecdh.getPublicKey(),
            computeSecret: (point: string) => {
              const secret = ecdh.computeSecret(point, "hex");
              calls += 1;
              return calls < 6 ? secret : alter(secret);
            },
          };
        },
      };
    };
    const throwing = () =>
      failingMidway(() => {
        throw new Error("native failure");
      });
    const lying = () => failingMidway(() => hexToBytes(keys["1"].slice(2)));

    const withoutDleq: Tamper = ({ id, amount, C_ }) => ({ id, amount, C_ });
    it.each<[string, () => object, Tamper]>([
      ["OpenSSL works", () => nodeCrypto, (signature) => signature],
      ["OpenSSL throws midway", throwing, (signature) => signature],
      ["OpenSSL answers wrongly midway", lying, (signature) => signature],
      ["there is no DLEQ", () => nodeCrypto, withoutDleq],
      ["there is no DLEQ and OpenSSL throws midway", throwing, withoutDleq],
      ["there is no DLEQ and OpenSSL answers wrongly", lying, withoutDleq],
    ])("all become cashu-ts's proofs when %s", async (_, native, tamper) => {
      const expected = await swapWith(globalThis.crypto, withoutDleq);
      const actual = await swapWith(native(), tamper);
      expect(stripDleq([...actual.send, ...actual.keep])).toEqual([
        ...expected.send,
        ...expected.keep,
      ]);
      expect(sumProofs(actual.send).toNumber()).toBe(5);
      expect(sumProofs(actual.keep).toNumber()).toBe(3);
    });

    it("are refused with cashu-ts's error when one DLEQ is bad", async () => {
      const badLast: Tamper = (signature, index) =>
        index === 0 ? signature : { ...signature, C_: keys["1"] };
      for (const crypto of [globalThis.crypto, nodeCrypto, throwing(), lying()])
        await expect(swapWith(crypto, badLast)).rejects.toThrow(
          "DLEQ verification failed on mint response",
        );
    });
  });

  describe("a received token", () => {
    // The Proof of https://github.com/cashubtc/nuts/blob/main/legacy/tests/12-tests.md
    const proof: Proof = {
      id: keyset(1).id,
      amount: Amount.from(1),
      secret:
        "daf4dd00a2b68a0858a80450f52c8a7d2ccf87d375e43e216e0c571f089f63e9",
      C: "024369d2d22a80ecf78f3937da9d5f30c1b9f74f0c32684d583cca0fa6a61cdcfc",
      dleq: {
        e: "b31e58ac6527f34975ffab13e70a48b6d2b0d35abc4b03f0151f09ee1a9763d4",
        s: "8fbae004c59e754d71df67e392b6ae4e29293113ddc2ec86592a0431d16306d8",
        r: "a6d13fcd7a18442e6076f5e1e7c887ad5de40a019824bdfa9fe740d302e8d861",
      },
    };
    /** The swap request the mint gets for a token of `proofs`. */
    const swapFor = async (proofs: Proof[]) => {
      serveMint([keyset(1)], [{ ...keyset(1), keys }]);
      const swap = vi
        .spyOn(Mint.prototype, "swap")
        .mockResolvedValue({ signatures: [] });
      const wallet = await loadWallet({
        Mint,
        Wallet,
        mintUrl,
        bip39seed: new Uint8Array(64).fill(7),
      });
      const preview = await wallet.prepareSwapToReceive(
        getEncodedToken({ mint: mintUrl, unit: "sat", proofs }),
        { keysetId: keyset(1).id },
        { type: "deterministic", counter: 3 },
      );
      await expect(wallet.completeSwap(preview)).rejects.toThrow(
        "Mint returned 0 signatures",
      );
      return swap.mock.lastCall?.[0];
    };

    it("is swapped by the same request with OpenSSL as without", async () => {
      const expected = await swapFor([proof]);
      vi.stubGlobal("crypto", nodeCrypto);
      const actual = await swapFor([proof]);
      expect(actual?.inputs).toHaveLength(1);
      expect(actual).toStrictEqual(expected);
    });

    it("is refused for one bad DLEQ among valid ones", async () => {
      vi.stubGlobal("crypto", nodeCrypto);
      const forged = { ...proof, C: keys["1"] };
      await expect(swapFor([proof, forged])).rejects.toThrow(
        "Token contains a proof with an invalid DLEQ",
      );
    });
  });

  it("asks for proof states with the same request with OpenSSL as without", async () => {
    serveMint([keyset(1)], [{ ...keyset(1), keys }]);
    const proofs = Array.from({ length: 6 }, (_, index) => ({
      id: keyset(1).id,
      secret: `secret ${index}`,
    }));
    const check = vi
      .spyOn(Mint.prototype, "check")
      .mockImplementation(async ({ Ys }) => ({
        states: Ys.map((Y, index) => ({
          Y,
          state: [
            CheckStateEnum.SPENT,
            CheckStateEnum.UNSPENT,
            CheckStateEnum.PENDING,
          ][index % 3]!,
          witness: null,
        })).reverse(),
      }));
    const expected = await (await load()).checkProofsStates(proofs);
    vi.stubGlobal("crypto", nodeCrypto);
    const wallet = await load();
    expect(await wallet.checkProofsStates(proofs)).toEqual(expected);
    expect(check.mock.calls[1]?.[0]).toEqual(check.mock.calls[0]?.[0]);

    check.mockResolvedValue({ states: expected.slice(1) });
    await expect(wallet.checkProofsStates(proofs)).rejects.toThrow(
      "Could not find state for proof with Y",
    );
  });

  it.each([
    ["more proofs than one request takes", 501, keyset(1).id],
    ["a keyset version this build does not know", 1, "02" + "ab".repeat(32)],
  ])("leaves the states of %s to cashu-ts", async (_, count, id) => {
    vi.stubGlobal("crypto", nodeCrypto);
    serveMint([keyset(1)], [{ ...keyset(1), keys }]);
    const cashuCheck = vi
      .spyOn(Wallet.prototype, "checkProofsStates")
      .mockResolvedValue([]);
    const proofs = Array.from({ length: count }, () => ({ id, secret: "s" }));
    await (await load()).checkProofsStates(proofs);
    expect(cashuCheck).toHaveBeenCalledWith(proofs);
  });
});
