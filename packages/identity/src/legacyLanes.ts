// Legacy migration; removal gate in linky-core/src/react/migrations/AGENTS.md
import { secp256k1 } from "@noble/curves/secp256k1";
import {
  bytesToHex,
  concatBytes,
  createView,
  utf8ToBytes,
} from "@noble/hashes/utils.js";
import { Effect } from "effect";
import { deriveOwnerPath } from "./derive";
import {
  type MasterSecret,
  OwnerKey,
  type OwnerLaneIndex,
  type OwnerRole,
} from "./domain";
import { IdentityDerivationError } from "./slip39";

const { Fn } = secp256k1.Point;
const HARDENED_OFFSET = 0x80000000;
const MASTER_KEY = utf8ToBytes("Bitcoin seed");
const BIP85_KEY = utf8ToBytes("bip-entropy-from-k");

/** A BIP-32 private node: the 32-byte key, then the 32-byte chain code. */
type PrivateNode = Uint8Array;

type HmacSha512 = (key: Uint8Array, message: Uint8Array) => Uint8Array;

const keyOf = (node: PrivateNode): bigint =>
  BigInt(`0x${bytesToHex(node.subarray(0, 32))}`);

const hardenedChild = (
  hmacSha512: HmacSha512,
  parent: PrivateNode,
  index: number,
): PrivateNode => {
  if (index >= HARDENED_OFFSET) throw new Error("Invalid index");
  const data = concatBytes(
    Uint8Array.of(0),
    parent.subarray(0, 32),
    new Uint8Array(4),
  );
  createView(data).setUint32(33, HARDENED_OFFSET + index);
  const child = hmacSha512(parent.subarray(32), data);
  const tweak = keyOf(child);
  const key = Fn.create(tweak + keyOf(parent));
  // BIP-32 skips an index whose key is off the curve, and so does @scure/bip32.
  if (tweak >= Fn.ORDER || key === 0n)
    return hardenedChild(hmacSha512, parent, index + 1);
  child.set(Fn.toBytes(key));
  return child;
};

/**
 * `deriveBip85Entropy` for a path whose levels are all hardened, which needs no
 * public key; HDKey computes one per level, 25 ms a lane on Hermes.
 */
export const deriveHardenedBip85Entropy = (
  seed: Uint8Array,
  path: string,
  hmacSha512: HmacSha512,
): Uint8Array => {
  const root = hmacSha512(MASTER_KEY, seed);
  if (!Fn.isValidNot0(keyOf(root))) throw new Error("Invalid private key");
  const node = path
    .replace(/^m\//, "")
    .split("/")
    .reduce<PrivateNode>((parent, level) => {
      const index = /^(\d+)'$/.exec(level)?.[1];
      if (index === undefined) throw new Error(`Not hardened: ${path}`);
      return hardenedChild(hmacSha512, parent, Number(index));
    }, root);
  return hmacSha512(BIP85_KEY, node.subarray(0, 32)).slice(0, 16);
};

/** The Evolu owner secret of a legacy lane: the entropy its owner mnemonic encodes. */
export const deriveLegacyLaneSecret = (
  masterSecret: MasterSecret,
  role: Exclude<OwnerRole, "meta">,
  index: OwnerLaneIndex,
  hmacSha512: HmacSha512,
): Effect.Effect<OwnerKey, IdentityDerivationError> =>
  Effect.try({
    try: () =>
      OwnerKey.make(
        deriveHardenedBip85Entropy(
          masterSecret,
          deriveOwnerPath(role, index),
          hmacSha512,
        ),
      ),
    catch: (cause) =>
      new IdentityDerivationError({
        cause,
        message: `Failed to derive legacy lane ${role}-${index}`,
      }),
  });
