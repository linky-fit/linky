import * as C from "@cashu/cashu-ts";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

const ORDER =
  0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const enc = new TextEncoder();
export interface NativeEcdh {
  setPrivateKey(privateKey: Uint8Array): void;
  getPublicKey(): Uint8Array;
}
export type CreateEcdh = (curveName: string) => NativeEcdh;
const isCreateEcdh = (v: unknown): v is CreateEcdh => typeof v === "function";
// react-native-quick-crypto installs OpenSSL createECDH on globalThis.crypto.
export const nativeCreateEcdh = (): CreateEcdh | null => {
  const c: unknown = globalThis.crypto;
  if (typeof c !== "object" || c === null) return null;
  const fn: unknown = Reflect.get(c, "createECDH");
  return isCreateEcdh(fn) ? fn : null;
};
const toBigInt = (b: Uint8Array) => BigInt(`0x${bytesToHex(b)}`);
const rand32 = () => globalThis.crypto.getRandomValues(new Uint8Array(32));
export const fastBlindMessage = (
  secret: Uint8Array,
  r?: bigint,
  createEcdh: CreateEcdh | null = nativeCreateEcdh(),
) => {
  if (!createEcdh) return C.blindMessage(secret, r);
  const scalar = r ?? (toBigInt(rand32()) % (ORDER - 1n)) + 1n;
  if (scalar <= 0n || scalar >= ORDER) return C.blindMessage(secret, r);
  const ecdh = createEcdh("secp256k1");
  ecdh.setPrivateKey(hexToBytes(scalar.toString(16).padStart(64, "0")));
  // Copy into plain Uint8Array so @noble/curves accepts Buffer subclasses.
  const pt = C.pointFromBytes(Uint8Array.from(ecdh.getPublicKey()));
  return { B_: C.hashToCurve(secret).add(pt), r: scalar, secret };
};
const mkOutput = (
  amount: C.AmountLike,
  secretHex: string,
  r: bigint | undefined,
  ksId: string,
  createEcdh: CreateEcdh | null,
) => {
  const secret = enc.encode(secretHex);
  const b = fastBlindMessage(secret, r, createEcdh);
  return new C.OutputData(
    { amount: C.Amount.from(amount), B_: b.B_.toHex(true), id: ksId },
    b.r,
    secret,
  );
};
export const createFastDeterministicOutput = (
  amount: C.AmountLike,
  seed: Uint8Array,
  counter: number,
  ksId: string,
  createEcdh: CreateEcdh | null = nativeCreateEcdh(),
): C.OutputData => {
  const { secret, blindingFactor } = C.deriveSecretAndBlindingFactor(
    seed,
    ksId,
    counter,
  );
  return mkOutput(
    amount,
    bytesToHex(secret),
    toBigInt(blindingFactor),
    ksId,
    createEcdh,
  );
};
const randOut = (a: C.AmountLike, ksId: string, e: CreateEcdh | null) =>
  mkOutput(a, bytesToHex(rand32()), undefined, ksId, e);
export const makeFastOutputDataCreator = (
  e: CreateEcdh | null = nativeCreateEcdh(),
): C.OutputDataCreator | undefined =>
  !e
    ? undefined
    : {
        createDeterministicData: (a, seed, c, ks, split) =>
          C.splitAmount(a, ks.keys, split).map((p, i) =>
            createFastDeterministicOutput(p, seed, c + i, ks.id, e),
          ),
        createSingleDeterministicData: (a, seed, c, ksId) =>
          createFastDeterministicOutput(a, seed, c, ksId, e),
        createRandomData: (a, ks, split) =>
          C.splitAmount(a, ks.keys, split).map((p) => randOut(p, ks.id, e)),
        createSingleRandomData: (a, ksId) => randOut(a, ksId, e),
        createP2PKData: C.OutputData.createP2PKData,
        createSingleP2PKData: C.OutputData.createSingleP2PKData,
      };
