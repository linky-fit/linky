import { pointFromHex } from "@cashu/cashu-ts";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

export const SECP256K1_ORDER =
  0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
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

/** `point` from compressed hex; cashu-ts checks that it lies on the curve. */
export const decompress = (
  native: NativeSecp256k1,
  compressed: string,
): Point => {
  const point = pointFromHex(
    String(
      native.ECDH.convertKey(compressed, CURVE, "hex", "hex", "uncompressed"),
    ),
  );
  if (point.toHex(true) !== compressed)
    throw new Error("native point differs from its encoding");
  return point;
};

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
