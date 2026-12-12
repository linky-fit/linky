import { hmac } from "@noble/hashes/hmac.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { HDKey } from "@scure/bip32";
import { entropyToMnemonic, mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import * as Id from "./index";

// Shared with Payky (src/core/modules/shared/cross-app-derivation.test.ts).
// Update both repos together if any path or vector intentionally changes.
const ROOT = HDKey.fromMasterSeed(
  hexToBytes("000102030405060708090a0b0c0d0e0f"),
);
const SLIP39_SHARE =
  "item lilac academic academic armed dress review premium imply typical dominant daisy voting random agency bike dive being coastal rocky";
const BIP85_KEY = new TextEncoder().encode("bip-entropy-from-k");
const ROLES: ReadonlyArray<Id.OwnerRole> = [
  "meta",
  "contacts",
  "cashu",
  "messages",
  "transactions",
  "identity",
];

const deriveEntropy = (path: string, len: 16 | 32): string => {
  const { privateKey } = ROOT.derive(path);
  if (!privateKey) throw new Error(`no private key at ${path}`);
  return bytesToHex(hmac(sha512, BIP85_KEY, privateKey).slice(0, len));
};

// Format: "role|lane|path|entropyHex|mnemonic"
const LINKY_OWNERS = [
  "meta|0|m/83696968'/39'/0'/24'/1'/0'|3dbb7bf6df96a48234e4a8746c7400a7|diet swift world sand heart donate squeeze never inner glove ability exist",
  "contacts|0|m/83696968'/39'/0'/24'/2'/0'|8c911ddc3d91b03a92b6a9e808ec494f|milk material jacket kite brand bubble enlist steel trend electric banner oyster",
  "contacts|1|m/83696968'/39'/0'/24'/2'/1'|7f6d342c3ece8f341e9867e33b9504cf|legal have arch laugh trophy old kidney artefact tobacco syrup donkey palace",
  "cashu|0|m/83696968'/39'/0'/24'/3'/0'|a6cc79dbf34bbc2cef1c8c398e8689a5|plug glow ivory track rookie biology round muscle define injury pen engine",
  "cashu|1|m/83696968'/39'/0'/24'/3'/1'|b69981c9b80febf6125bc7a285327673|repair slot include hybrid wrong wild enact jump penalty civil outside travel",
  "messages|0|m/83696968'/39'/0'/24'/4'/0'|20173da4ad3f07eff8cf23eb01c8a393|cactus rigid hard foil vacant wave tobacco tongue twelve atom cigar chase",
  "messages|1|m/83696968'/39'/0'/24'/4'/1'|df6a9d56250629b57c98faaf7844c5f6|term female few energy glad survey venue butter quarter season cousin undo",
  "transactions|0|m/83696968'/39'/0'/24'/5'/0'|a108cfb256968b6424dd022203178e8a|patient edit uncle pudding hamster rare nature park capital board together bench",
  "transactions|1|m/83696968'/39'/0'/24'/5'/1'|43d4e0d9ec58c93686745ca21492d139|duck poem cushion suffer milk opera border merit pear pig reform indicate",
  "identity|0|m/83696968'/39'/0'/24'/6'/0'|81223ecef72d70f78a7fe39ecfd9f1d8|license ball recipe unusual strike knock clarify wise paddle learn ladder rack",
];

// Format: "name|bytes|path|entropyHex|mnemonic"
const PAYKY_VECTORS = [
  "paykyEvoluOwner|32|m/83696968'/39'/0'/24'/1'|752f4f00e250861b5bd7c79077eb20cae8a18bb3c8cb7f54be5c6a1de8e48b0c|",
  "paykySparkWallet|16|m/83696968'/39'/0'/12'/0'|a8117f2ba9ed92d57c35e5997ecf9ca8|pool message slab fatigue summer height valid royal offer wait transfer expand",
];

describe("cross-app derivation vectors (shared with Payky)", () => {
  test.each(PAYKY_VECTORS)("Payky vector %s", (row) => {
    const [, len = "16", path = "", hex = "", mnemonic = ""] = row.split("|");
    expect(deriveEntropy(path, len === "32" ? 32 : 16)).toBe(hex);
    if (mnemonic)
      expect(entropyToMnemonic(hexToBytes(hex), wordlist)).toBe(mnemonic);
  });

  test("derives every Linky owner lane key and mnemonic from its pinned vector", async () => {
    const run = Effect.runPromise;
    const share = await run(Id.parseSlip39Share(SLIP39_SHARE));
    const secret = await run(Id.recoverMasterSecretFromSlip39Share(share));
    const rows = LINKY_OWNERS.map((r) => r.split("|"));
    const reqs = await Promise.all(
      rows.map(async ([r = "", lane = "0"]) => ({
        role: ROLES.find((x) => x === r) ?? "meta",
        index: await run(Id.parseOwnerLaneIndex(Number(lane))),
      })),
    );
    const out = await run(
      Id.deriveOwnerMnemonicsFromMasterSecret(secret, reqs),
    );
    rows.forEach(([, , path = "", hex = "", expected = ""], i) => {
      expect(deriveEntropy(path, 16)).toBe(hex);
      expect(out[i]).toBe(expected);
      expect(bytesToHex(mnemonicToEntropy(out[i] ?? "", wordlist))).toBe(hex);
    });
  });
});
