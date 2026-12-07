import {
  Amount,
  blindMessage,
  deriveSecretAndBlindingFactor,
  hashToCurve,
  OutputData,
  pointFromBytes,
  splitAmount,
  type AmountLike,
  type HasKeysetKeys,
  type OutputDataCreator,
  type OutputDataLike,
  type P2PKOptions,
} from "@cashu/cashu-ts";
import { bytesToHex } from "@noble/hashes/utils.js";

const SECP256K1_ORDER =
  0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

const textEncoder = new TextEncoder();

export interface NativeEcdh {
  setPrivateKey(privateKey: Uint8Array): void;
  getPublicKey(): Uint8Array;
}

export type CreateEcdh = (curveName: string) => NativeEcdh;

const isCreateEcdh = (value: unknown): value is CreateEcdh =>
  typeof value === "function";

// react-native-quick-crypto installs OpenSSL's createECDH on globalThis.crypto;
// web and Node omit it and fall back to cashu-ts's pure-JS secp256k1.
export const nativeCreateEcdh = (): CreateEcdh | null => {
  const cryptoObj: unknown = globalThis.crypto;
  if (typeof cryptoObj !== "object" || cryptoObj === null) return null;
  const candidate: unknown = Reflect.get(cryptoObj, "createECDH");
  return isCreateEcdh(candidate) ? candidate : null;
};

const bigIntToBytes32 = (value: bigint): Uint8Array => {
  const bytes = new Uint8Array(32);
  let remaining = value;
  for (let i = 31; i >= 0; i -= 1) {
    bytes[i] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  return bytes;
};

const bytesToBigInt = (bytes: Uint8Array): bigint => {
  let result = 0n;
  for (const byte of bytes) {
    result = (result << 8n) | BigInt(byte);
  }
  return result;
};

const randomBlindingFactor = (): bigint => {
  const raw = new Uint8Array(32);
  globalThis.crypto.getRandomValues(raw);
  return (bytesToBigInt(raw) % (SECP256K1_ORDER - 1n)) + 1n;
};

/**
 * Cashu BDHKE blinding `B_ = hashToCurve(secret) + r * G`.
 * Uses OpenSSL `createECDH("secp256k1")` for `r * G` when available on Hermes
 * (~0.1 ms vs ~30 ms in pure-JS BigInt), falling back to cashu-ts.
 */
export const fastBlindMessage = (
  secret: Uint8Array,
  r?: bigint,
  createEcdh: CreateEcdh | null = nativeCreateEcdh(),
) => {
  if (createEcdh === null) {
    return blindMessage(secret, r);
  }
  const scalar = r === undefined ? randomBlindingFactor() : r;
  if (scalar <= 0n || scalar >= SECP256K1_ORDER) {
    return blindMessage(secret, r);
  }
  const ecdh = createEcdh("secp256k1");
  ecdh.setPrivateKey(bigIntToBytes32(scalar));
  const rawPoint = ecdh.getPublicKey();
  // Copy into a plain Uint8Array so @noble/curves accepts Buffer subclasses.
  const point = pointFromBytes(Uint8Array.from(rawPoint));
  const B_ = hashToCurve(secret).add(point);
  return { B_, r: scalar, secret };
};

/**
 * Builds a single deterministic `OutputData` for `(seed, keysetId, counter)`
 * using `fastBlindMessage`.
 */
export const createFastDeterministicOutput = (
  amount: AmountLike,
  seed: Uint8Array,
  counter: number,
  keysetId: string,
  createEcdh: CreateEcdh | null = nativeCreateEcdh(),
): OutputData => {
  const { secret, blindingFactor } = deriveSecretAndBlindingFactor(
    seed,
    keysetId,
    counter,
  );
  const secretBytes = textEncoder.encode(bytesToHex(secret));
  const r = bytesToBigInt(blindingFactor);
  const { B_ } = fastBlindMessage(secretBytes, r, createEcdh);
  return new OutputData(
    { amount: Amount.from(amount), B_: B_.toHex(true), id: keysetId },
    r,
    secretBytes,
  );
};

const createFastRandomOutput = (
  amount: AmountLike,
  keysetId: string,
  createEcdh: CreateEcdh | null,
): OutputData => {
  const raw = new Uint8Array(32);
  globalThis.crypto.getRandomValues(raw);
  const secretBytes = textEncoder.encode(bytesToHex(raw));
  const { B_, r } = fastBlindMessage(secretBytes, undefined, createEcdh);
  return new OutputData(
    { amount: Amount.from(amount), B_: B_.toHex(true), id: keysetId },
    r,
    secretBytes,
  );
};

/**
 * Returns an OpenSSL-accelerated `OutputDataCreator` when `createECDH` is
 * present (Hermes with react-native-quick-crypto), or `undefined` to let
 * cashu-ts use its built-in creator.
 */
export const makeFastOutputDataCreator = (
  createEcdh: CreateEcdh | null = nativeCreateEcdh(),
): OutputDataCreator | undefined => {
  if (createEcdh === null) return undefined;
  return {
    createDeterministicData: (
      amount: AmountLike,
      seed: Uint8Array,
      counter: number,
      keyset: HasKeysetKeys,
      customSplit?: AmountLike[],
    ): OutputDataLike[] =>
      splitAmount(amount, keyset.keys, customSplit).map((part, index) =>
        createFastDeterministicOutput(
          part,
          seed,
          counter + index,
          keyset.id,
          createEcdh,
        ),
      ),
    createSingleDeterministicData: (
      amount: AmountLike,
      seed: Uint8Array,
      counter: number,
      keysetId: string,
    ): OutputDataLike =>
      createFastDeterministicOutput(
        amount,
        seed,
        counter,
        keysetId,
        createEcdh,
      ),
    createRandomData: (
      amount: AmountLike,
      keyset: HasKeysetKeys,
      customSplit?: AmountLike[],
    ): OutputDataLike[] =>
      splitAmount(amount, keyset.keys, customSplit).map((part) =>
        createFastRandomOutput(part, keyset.id, createEcdh),
      ),
    createSingleRandomData: (
      amount: AmountLike,
      keysetId: string,
    ): OutputDataLike => createFastRandomOutput(amount, keysetId, createEcdh),
    createP2PKData: (
      p2pk: P2PKOptions,
      amount: AmountLike,
      keyset: HasKeysetKeys,
      customSplit?: AmountLike[],
    ): OutputDataLike[] =>
      OutputData.createP2PKData(p2pk, amount, keyset, customSplit),
    createSingleP2PKData: (
      p2pk: P2PKOptions,
      amount: AmountLike,
      keysetId: string,
    ): OutputDataLike =>
      OutputData.createSingleP2PKData(p2pk, amount, keysetId),
  };
};
