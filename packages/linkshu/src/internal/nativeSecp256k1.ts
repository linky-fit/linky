import { hashToCurve, pointFromHex } from "@cashu/cashu-ts";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  bytesToHex,
  concatBytes,
  hexToBytes,
  utf8ToBytes,
} from "@noble/hashes/utils.js";

export const SECP256K1_ORDER =
  0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const FIELD_PRIME =
  0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const CURVE = "secp256k1";

export type Point = ReturnType<typeof pointFromHex>;

export interface NativeEcdh {
  setPrivateKey(privateKey: Uint8Array): void;
  getPublicKey(): Uint8Array;
  computeSecret(otherPublicKey: string, inputEncoding: "hex"): Uint8Array;
}

export type CreateEcdh = (curveName: string) => NativeEcdh;

/** The part of `node:crypto` that react-native-quick-crypto backs with OpenSSL. */
export interface NativeSecp256k1 {
  readonly createECDH: CreateEcdh;
  readonly ECDH: {
    convertKey(
      key: string,
      curve: string,
      inputEncoding: "hex",
      outputEncoding: "hex",
      format: "uncompressed",
    ): unknown;
  };
}

const memberOf = (value: unknown, name: string): unknown =>
  (typeof value === "object" && value !== null) || typeof value === "function"
    ? Reflect.get(value, name)
    : undefined;

const isCreateEcdh = (value: unknown): value is CreateEcdh =>
  typeof value === "function";

const isNativeSecp256k1 = (value: unknown): value is NativeSecp256k1 =>
  isCreateEcdh(memberOf(value, "createECDH")) &&
  typeof memberOf(memberOf(value, "ECDH"), "convertKey") === "function";

// react-native-quick-crypto installs itself as globalThis.crypto; the Web
// Crypto of browsers and Node has neither member, so they use cashu-ts.
export const nativeSecp256k1 = (): NativeSecp256k1 | null => {
  const candidate: unknown = globalThis.crypto;
  return isNativeSecp256k1(candidate) ? candidate : null;
};

export const nativeCreateEcdh = (): CreateEcdh | null => {
  const candidate = memberOf(globalThis.crypto, "createECDH");
  return isCreateEcdh(candidate) ? candidate : null;
};

export const scalarToHex = (scalar: bigint): string =>
  scalar.toString(16).padStart(64, "0");

/** Only the encoding cashu-ts writes: 64 lowercase hex digits. */
export const scalarFromHex = (hex: string): bigint => {
  const scalar = BigInt(`0x${hex}`);
  if (scalarToHex(scalar) !== hex) throw new Error("non-canonical scalar");
  return scalar;
};

const ecdhWith = (native: NativeSecp256k1, scalar: bigint): NativeEcdh => {
  if (scalar <= 0n || scalar >= SECP256K1_ORDER)
    throw new Error("scalar out of range");
  const ecdh = native.createECDH(CURVE);
  ecdh.setPrivateKey(hexToBytes(scalarToHex(scalar)));
  return ecdh;
};

const convertKey = (native: NativeSecp256k1, compressed: string): string =>
  String(
    native.ECDH.convertKey(compressed, CURVE, "hex", "hex", "uncompressed"),
  );

/** cashu-ts's parser checks that the point OpenSSL returned lies on the curve. */
const matchingPoint = (uncompressed: string, compressed: string): Point => {
  const point = pointFromHex(uncompressed);
  if (point.toHex(true) !== compressed)
    throw new Error("native point differs from its encoding");
  return point;
};

export const decompress = (
  native: NativeSecp256k1,
  compressed: string,
): Point => matchingPoint(convertKey(native, compressed), compressed);

export const multiplyBase = (native: NativeSecp256k1, scalar: bigint): Point =>
  pointFromHex(
    bytesToHex(Uint8Array.from(ecdhWith(native, scalar).getPublicKey())),
  );

/** `scalar * point` or its negation: ECDH returns the x coordinate alone. */
const multiplyUpToSign = (
  native: NativeSecp256k1,
  scalar: bigint,
  point: Point,
): Point => {
  const x = ecdhWith(native, scalar).computeSecret(point.toHex(false), "hex");
  return decompress(native, `02${bytesToHex(Uint8Array.from(x))}`);
};

/**
 * `scalar * point`. Of the two candidates ECDH leaves, the product is the one
 * that gives `(scalar + 1) * point` when `point` is added. Throws when neither
 * does, so an inconsistent native answer is never returned.
 */
export const multiply = (
  native: NativeSecp256k1,
  scalar: bigint,
  point: Point,
): Point => {
  const candidate = multiplyUpToSign(native, scalar, point);
  const next = multiplyUpToSign(native, scalar + 1n, point);
  const product = [candidate, candidate.negate()].find((option) => {
    const sum = option.add(point);
    return sum.equals(next) || sum.equals(next.negate());
  });
  if (product === undefined) throw new Error("inconsistent native ECDH");
  return product;
};

/**
 * Proves that no point has this x: x^3 + 7 has no square root when its Jacobi
 * symbol over the prime field is -1. A tenth of cashu-ts's own check.
 */
const isOffCurve = (x: bigint): boolean => {
  let numerator = (x ** 3n + 7n) % FIELD_PRIME;
  let denominator = FIELD_PRIME;
  let symbol = 1;
  while (numerator !== 0n) {
    while ((numerator & 1n) === 0n) {
      numerator >>= 1n;
      const rest = denominator & 7n;
      if (rest === 3n || rest === 5n) symbol = -symbol;
    }
    if ((numerator & 3n) === 3n && (denominator & 3n) === 3n) symbol = -symbol;
    [numerator, denominator] = [denominator % numerator, numerator];
  }
  return denominator === 1n && symbol === -1;
};

const HASH_TO_CURVE_DOMAIN = utf8ToBytes("Secp256k1_HashToCurve_Cashu_");
/** Half of all hashes are the x of a point, so running out means OpenSSL is broken. */
const MAX_HASHES = 64;

const firstPoint = (
  native: NativeSecp256k1,
  messageHash: Uint8Array,
): Point => {
  const counter = new DataView(new ArrayBuffer(4));
  for (let count = 0; count < MAX_HASHES; count += 1) {
    counter.setUint32(0, count, true);
    const x = sha256(concatBytes(messageHash, new Uint8Array(counter.buffer)));
    const compressed = `02${bytesToHex(x)}`;
    let uncompressed: string;
    try {
      uncompressed = convertKey(native, compressed);
    } catch (error) {
      // OpenSSL also throws when the call itself fails.
      if (!isOffCurve(BigInt(`0x${bytesToHex(x)}`))) throw error;
      continue;
    }
    return matchingPoint(uncompressed, compressed);
  }
  throw new Error("no hash is on the curve");
};

/**
 * NUT-00 `hashToCurve`: OpenSSL finds the first hash that is on the curve.
 * cashu-ts hashes the message instead whenever a native call fails.
 */
export const fastHashToCurve = (
  native: NativeSecp256k1,
  message: Uint8Array,
): Point => {
  try {
    return firstPoint(
      native,
      sha256(concatBytes(HASH_TO_CURVE_DOMAIN, message)),
    );
  } catch {
    return hashToCurve(message);
  }
};
