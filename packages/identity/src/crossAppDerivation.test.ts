import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { HDKey } from "@scure/bip32";
import { entropyToMnemonic, mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { Effect, Schema } from "effect";
import { describe, expect, test } from "vitest";
import { OwnerLaneIndex, type OwnerRole } from "./domain";
import { deriveOwnerMnemonicsFromMasterSecret } from "./derive";
import { parseSlip39Share, recoverMasterSecretFromSlip39Share } from "./slip39";

/**
 * Cross-app seed and key derivation vectors shared between Linky and Payky.
 *
 * The identical vector table lives in both repos:
 *   linky: packages/identity/src/crossAppDerivation.test.ts
 *   payky: src/core/modules/shared/cross-app-derivation.test.ts
 *
 * Both apps derive everything from a 16-byte master secret carried by a
 * 20-word SLIP-39 share (empty passphrase) via BIP-32 plus BIP-85-style
 * entropy (HMAC-SHA512 keyed "bip-entropy-from-k" over the derived node's
 * private key). A user's share must recover the same master secret in both
 * apps, and the shared cashu path must yield the same wallet.
 *
 * If a change here is intentional, update BOTH copies in the same way —
 * a mismatch means one app broke seed compatibility with the other.
 */
const MASTER_SECRET_HEX = "000102030405060708090a0b0c0d0e0f";
const SLIP39_SHARE =
  "item lilac academic academic armed dress review premium imply typical dominant daisy voting random agency bike dive being coastal rocky";

interface Bip85Vector {
  readonly path: string;
  readonly entropyBytes: 16 | 32;
  readonly entropyHex: string;
  readonly mnemonic?: string;
}

const LINKY_OWNER_VECTORS: Record<string, Bip85Vector> = {
  linkyMetaOwner: {
    path: "m/83696968'/39'/0'/24'/1'/0'",
    entropyBytes: 16,
    entropyHex: "3dbb7bf6df96a48234e4a8746c7400a7",
    mnemonic:
      "diet swift world sand heart donate squeeze never inner glove ability exist",
  },
  linkyContactsOwner0: {
    path: "m/83696968'/39'/0'/24'/2'/0'",
    entropyBytes: 16,
    entropyHex: "8c911ddc3d91b03a92b6a9e808ec494f",
    mnemonic:
      "milk material jacket kite brand bubble enlist steel trend electric banner oyster",
  },
  linkyContactsOwner1: {
    path: "m/83696968'/39'/0'/24'/2'/1'",
    entropyBytes: 16,
    entropyHex: "7f6d342c3ece8f341e9867e33b9504cf",
    mnemonic:
      "legal have arch laugh trophy old kidney artefact tobacco syrup donkey palace",
  },
  linkyCashuOwner0: {
    path: "m/83696968'/39'/0'/24'/3'/0'",
    entropyBytes: 16,
    entropyHex: "a6cc79dbf34bbc2cef1c8c398e8689a5",
    mnemonic:
      "plug glow ivory track rookie biology round muscle define injury pen engine",
  },
  linkyCashuOwner1: {
    path: "m/83696968'/39'/0'/24'/3'/1'",
    entropyBytes: 16,
    entropyHex: "b69981c9b80febf6125bc7a285327673",
    mnemonic:
      "repair slot include hybrid wrong wild enact jump penalty civil outside travel",
  },
  linkyMessagesOwner0: {
    path: "m/83696968'/39'/0'/24'/4'/0'",
    entropyBytes: 16,
    entropyHex: "20173da4ad3f07eff8cf23eb01c8a393",
    mnemonic:
      "cactus rigid hard foil vacant wave tobacco tongue twelve atom cigar chase",
  },
  linkyMessagesOwner1: {
    path: "m/83696968'/39'/0'/24'/4'/1'",
    entropyBytes: 16,
    entropyHex: "df6a9d56250629b57c98faaf7844c5f6",
    mnemonic:
      "term female few energy glad survey venue butter quarter season cousin undo",
  },
  linkyTransactionsOwner0: {
    path: "m/83696968'/39'/0'/24'/5'/0'",
    entropyBytes: 16,
    entropyHex: "a108cfb256968b6424dd022203178e8a",
    mnemonic:
      "patient edit uncle pudding hamster rare nature park capital board together bench",
  },
  linkyTransactionsOwner1: {
    path: "m/83696968'/39'/0'/24'/5'/1'",
    entropyBytes: 16,
    entropyHex: "43d4e0d9ec58c93686745ca21492d139",
    mnemonic:
      "duck poem cushion suffer milk opera border merit pear pig reform indicate",
  },
  linkyIdentityOwner: {
    path: "m/83696968'/39'/0'/24'/6'/0'",
    entropyBytes: 16,
    entropyHex: "81223ecef72d70f78a7fe39ecfd9f1d8",
    mnemonic:
      "license ball recipe unusual strike knock clarify wise paddle learn ladder rack",
  },
};

const PAYKY_VECTORS: Record<string, Bip85Vector> = {
  paykyEvoluOwner: {
    path: "m/83696968'/39'/0'/24'/1'",
    entropyBytes: 32,
    entropyHex:
      "752f4f00e250861b5bd7c79077eb20cae8a18bb3c8cb7f54be5c6a1de8e48b0c",
  },
  paykySparkWallet: {
    path: "m/83696968'/39'/0'/12'/0'",
    entropyBytes: 16,
    entropyHex: "a8117f2ba9ed92d57c35e5997ecf9ca8",
    mnemonic:
      "pool message slab fatigue summer height valid royal offer wait transfer expand",
  },
};

const BIP85_HMAC_KEY = new TextEncoder().encode("bip-entropy-from-k");

const deriveEntropy = (path: string, entropyBytes: 16 | 32): string => {
  const root = HDKey.fromMasterSeed(hexToBytes(MASTER_SECRET_HEX));
  const privateKey = root.derive(path).privateKey;
  if (!privateKey) throw new Error(`no private key at ${path}`);
  return bytesToHex(
    hmac(sha512, BIP85_HMAC_KEY, privateKey).slice(0, entropyBytes),
  );
};

describe("cross-app derivation vectors (shared with Payky)", () => {
  test.each(Object.entries(PAYKY_VECTORS))(
    "path %s yields its pinned BIP-85 entropy and mnemonic",
    (_name, vector) => {
      expect(deriveEntropy(vector.path, vector.entropyBytes)).toBe(
        vector.entropyHex,
      );
      if (vector.mnemonic !== undefined) {
        expect(entropyToMnemonic(hexToBytes(vector.entropyHex), wordlist)).toBe(
          vector.mnemonic,
        );
      }
    },
  );
});

const lane = (index: number): OwnerLaneIndex =>
  Schema.decodeUnknownSync(OwnerLaneIndex)(index);

describe("@linky-fit/identity API matches the cross-app vectors", () => {
  test("derives every owner lane key and mnemonic from its pinned vector", async () => {
    const share = await Effect.runPromise(parseSlip39Share(SLIP39_SHARE));
    const masterSecret = await Effect.runPromise(
      recoverMasterSecretFromSlip39Share(share),
    );
    const roleLanes: ReadonlyArray<
      readonly [string, OwnerRole, OwnerLaneIndex]
    > = [
      ["linkyMetaOwner", "meta", lane(0)],
      ["linkyIdentityOwner", "identity", lane(0)],
      ["linkyContactsOwner0", "contacts", lane(0)],
      ["linkyContactsOwner1", "contacts", lane(1)],
      ["linkyCashuOwner0", "cashu", lane(0)],
      ["linkyCashuOwner1", "cashu", lane(1)],
      ["linkyMessagesOwner0", "messages", lane(0)],
      ["linkyMessagesOwner1", "messages", lane(1)],
      ["linkyTransactionsOwner0", "transactions", lane(0)],
      ["linkyTransactionsOwner1", "transactions", lane(1)],
    ];
    for (const [name, role, index] of roleLanes) {
      const [mnemonic] = await Effect.runPromise(
        deriveOwnerMnemonicsFromMasterSecret(masterSecret, [{ role, index }]),
      );
      expect(`${name}:${mnemonic}`).toBe(
        `${name}:${LINKY_OWNER_VECTORS[name]?.mnemonic}`,
      );
      expect(
        `${name}:${bytesToHex(mnemonicToEntropy(mnemonic ?? "", wordlist))}`,
      ).toBe(`${name}:${LINKY_OWNER_VECTORS[name]?.entropyHex}`);
    }
  });
});
