import { Effect } from "effect";
import { expect, test } from "vitest";
import { OwnerLaneIndex, type OwnerRole } from "./domain";
import { deriveOwnerMnemonicsFromMasterSecret } from "./derive";
import { parseSlip39Share, recoverMasterSecretFromSlip39Share } from "./slip39";

/**
 * Linky's rotated owner lanes, part of the derivation vectors shared with
 * Payky; derivationVectors.test.ts pins lane 0 from the same share:
 *   linky: packages/identity/src/crossAppDerivation.test.ts
 *   payky: src/core/modules/shared/cross-app-derivation.test.ts
 *
 * Both apps derive everything from a 16-byte master secret carried by a
 * 20-word SLIP-39 share (empty passphrase) via BIP-32 plus BIP-85-style
 * entropy (HMAC-SHA512 keyed "bip-entropy-from-k" over the derived node's
 * private key). A user's share must recover the same master secret in both
 * apps, and the shared cashu path must yield the same wallet.
 *
 * If a change here is intentional, update Payky's copy in the same way —
 * a mismatch means one app broke seed compatibility with the other.
 */
const SLIP39_SHARE =
  "item lilac academic academic armed dress review premium imply typical dominant daisy voting random agency bike dive being coastal rocky";

const LINKY_OWNER_VECTORS: ReadonlyArray<readonly [OwnerRole, number, string]> =
  [
    [
      "contacts",
      1,
      "legal have arch laugh trophy old kidney artefact tobacco syrup donkey palace",
    ],
    [
      "cashu",
      1,
      "repair slot include hybrid wrong wild enact jump penalty civil outside travel",
    ],
    [
      "messages",
      1,
      "term female few energy glad survey venue butter quarter season cousin undo",
    ],
    [
      "transactions",
      1,
      "duck poem cushion suffer milk opera border merit pear pig reform indicate",
    ],
  ];

test("derives every rotated owner lane mnemonic from the shared share", async () => {
  const masterSecret = await Effect.runPromise(
    Effect.flatMap(
      parseSlip39Share(SLIP39_SHARE),
      recoverMasterSecretFromSlip39Share,
    ),
  );
  const mnemonics = await Effect.runPromise(
    deriveOwnerMnemonicsFromMasterSecret(
      masterSecret,
      LINKY_OWNER_VECTORS.map(([role, index]) => ({
        role,
        index: OwnerLaneIndex.make(index),
      })),
    ),
  );
  expect(mnemonics).toEqual(
    LINKY_OWNER_VECTORS.map(([, , mnemonic]) => mnemonic),
  );
});
