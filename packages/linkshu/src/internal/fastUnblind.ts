import {
  hash_e,
  OutputData,
  stripDleq,
  type HasKeysetKeys,
  type Proof,
  type SerializedBlindedSignature,
  type SerializedDLEQ,
  type Token,
} from "@cashu/cashu-ts";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import {
  decompress,
  fastHashToCurve,
  multiply,
  multiplyBase,
  nativeSecp256k1,
  scalarFromHex,
  scalarToHex,
  type NativeSecp256k1,
  type Point,
} from "./nativeSecp256k1";

const mintKey = (
  native: NativeSecp256k1,
  keyset: HasKeysetKeys,
  amount: Proof["amount"],
): Point => {
  const key = keyset.keys[amount.toString()];
  if (key === undefined) throw new Error("no key for amount");
  return decompress(native, key);
};

/** NUT-12: `e` commits to `R1 = s*G - e*K` and `R2 = s*B_ - e*C_`. */
const assertDleq = (
  native: NativeSecp256k1,
  dleq: SerializedDLEQ,
  B_: Point,
  C_: Point,
  K: Point,
): void => {
  const s = scalarFromHex(dleq.s);
  const e = scalarFromHex(dleq.e);
  const R1 = multiplyBase(native, s).subtract(multiply(native, e, K));
  const R2 = multiply(native, s, B_).subtract(multiply(native, e, C_));
  if (bytesToHex(hash_e([R1, R2, K, C_])) !== dleq.e)
    throw new Error("DLEQ mismatch");
};

/** What `OutputData.toProof` returns, or a throw whenever that is in doubt. */
const nativeToProof = (
  native: NativeSecp256k1,
  output: OutputData,
  signature: SerializedBlindedSignature,
  keyset: HasKeysetKeys,
): Proof => {
  const { blindedMessage, blindingFactor, ephemeralE, secret } = output;
  const { amount, dleq, id } = signature;
  // cashu-ts 4.10.2 and later accept another keyset only for blank outputs.
  if (id !== blindedMessage.id)
    throw new Error("signature is from another keyset");
  const K = mintKey(native, keyset, amount);
  const C_ = decompress(native, signature.C_);
  if (dleq) {
    assertDleq(native, dleq, decompress(native, blindedMessage.B_), C_, K);
  }
  return {
    id,
    amount,
    C: C_.subtract(multiply(native, blindingFactor, K)).toHex(true),
    secret: new TextDecoder().decode(secret),
    ...(dleq && {
      dleq: { s: dleq.s, e: dleq.e, r: scalarToHex(blindingFactor) },
    }),
    ...(ephemeralE && { p2pk_e: ephemeralE }),
  };
};

/**
 * cashu-ts `OutputData` that unblinds with OpenSSL where the platform has it.
 * cashu-ts repeats anything the native path does not vouch for, so a rejected
 * signature fails with cashu-ts's own error.
 */
export class FastOutputData extends OutputData {
  static from(output: OutputData): FastOutputData {
    return new FastOutputData(
      output.blindedMessage,
      output.blindingFactor,
      output.secret,
      output.ephemeralE,
    );
  }

  override toProof(
    signature: SerializedBlindedSignature,
    keyset: HasKeysetKeys,
  ): Proof {
    const native = nativeSecp256k1();
    // cashu-ts versions differ on how they decode non-ASCII secrets.
    if (native !== null && this.secret.every((byte) => byte < 128)) {
      try {
        return nativeToProof(native, this, signature, keyset);
      } catch {
        // cashu-ts below decides.
      }
    }
    return super.toProof(signature, keyset);
  }
}

const hasVerifiedDleq = (
  native: NativeSecp256k1,
  { amount, C, dleq, id, secret }: Proof,
  keysetOf: (id: string) => HasKeysetKeys,
): boolean => {
  if (dleq?.r === undefined) return false;
  try {
    const K = mintKey(native, keysetOf(id), amount);
    const r = scalarFromHex(dleq.r);
    const Y = fastHashToCurve(native, utf8ToBytes(secret));
    const B_ = Y.add(multiplyBase(native, r));
    const C_ = decompress(native, C).add(multiply(native, r, K));
    assertDleq(native, dleq, B_, C_, K);
    return true;
  } catch {
    return false;
  }
};

/**
 * `token` without the DLEQs OpenSSL verified, so that cashu-ts checks only the
 * others. Swap inputs never carry a DLEQ to the mint.
 */
export const withoutVerifiedDleqs = (
  native: NativeSecp256k1,
  token: Token,
  keysetOf: (id: string) => HasKeysetKeys,
): Token => ({
  ...token,
  proofs: token.proofs.flatMap((proof) =>
    hasVerifiedDleq(native, proof, keysetOf) ? stripDleq([proof]) : [proof],
  ),
});
