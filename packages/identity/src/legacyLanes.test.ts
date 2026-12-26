// Legacy migration; removal gate in linky-core/src/react/migrations/AGENTS.md
import { hmac } from "@noble/hashes/hmac.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { HDKey } from "@scure/bip32";
import { expect, test } from "vitest";
import { deriveBip85Entropy } from "./bip85";
import { deriveOwnerPath } from "./derive";
import { OwnerLaneIndex } from "./domain";
import { deriveHardenedBip85Entropy } from "./legacyLanes";

const CURVE_ORDER =
  0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const LANE_ROLES = [
  "identity",
  "contacts",
  "cashu",
  "messages",
  "transactions",
] as const;

const hmacSha512 = (key: Uint8Array, message: Uint8Array) =>
  hmac(sha512, key, message);
/** Returns these outputs first, to reach the cases no seed is known for. */
const forcedHmac = (...outputs: Uint8Array[]) => {
  const forced = [...outputs];
  return (key: Uint8Array, message: Uint8Array) =>
    forced.shift() ?? hmacSha512(key, message);
};
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const bytes32 = (value: bigint) =>
  Uint8Array.from(Buffer.from(value.toString(16).padStart(64, "0"), "hex"));
const seedOf = (n: number, length: number) =>
  hmacSha512(Uint8Array.of(n), new Uint8Array(1)).slice(0, length);

test("derives what HDKey derives for every kind of lane", () => {
  for (let n = 0; n < 6; n += 1) {
    const seed = seedOf(n, n % 2 === 0 ? 16 : 32);
    const root = HDKey.fromMasterSeed(seed);
    for (const role of LANE_ROLES)
      for (const index of [0, 1, 27, 2 ** 31 - 1]) {
        const path = deriveOwnerPath(role, OwnerLaneIndex.make(index));
        expect(hex(deriveHardenedBip85Entropy(seed, path, hmacSha512))).toBe(
          hex(deriveBip85Entropy(root, path, 16)),
        );
      }
  }
});

test.each([
  ["a zero tweak", () => 0n],
  ["the largest valid tweak", () => CURVE_ORDER - 1n],
  ["a tweak at the curve order", () => CURVE_ORDER],
  ["a tweak above the curve order", () => 2n ** 256n - 1n],
  ["a zero child key", (parent: bigint) => CURVE_ORDER - parent],
])("treats %s as HDKey does", (_name, tweakFor) => {
  const seed = seedOf(7, 16);
  const root = HDKey.fromMasterSeed(seed);
  if (!root.privateKey) throw new Error("no root key");
  const output = new Uint8Array(64).fill(5);
  output.set(bytes32(tweakFor(BigInt(`0x${hex(root.privateKey)}`))));
  const rootNode = hmacSha512(new TextEncoder().encode("Bitcoin seed"), seed);

  expect(
    hex(
      deriveHardenedBip85Entropy(
        seed,
        "m/4'/9'",
        forcedHmac(rootNode, output.slice()),
      ),
    ),
  ).toBe(
    hex(deriveBip85Entropy(root.deriveChild(2 ** 31 + 4, output), "m/9'", 16)),
  );
});

test.each([0n, CURVE_ORDER])("refuses the root key %s", (key) => {
  const root = Uint8Array.from([...bytes32(key), ...new Uint8Array(32)]);
  expect(() =>
    deriveHardenedBip85Entropy(seedOf(7, 16), "m/0'", forcedHmac(root)),
  ).toThrow("Invalid private key");
});

test.each(["m/44'/0", "m/0/1'", "m", "m/1h", "m/2147483648'"])(
  "refuses %s, a path it cannot derive",
  (path) => {
    expect(() =>
      deriveHardenedBip85Entropy(seedOf(7, 16), path, hmacSha512),
    ).toThrow();
  },
);
