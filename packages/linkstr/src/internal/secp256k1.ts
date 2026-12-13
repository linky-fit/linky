import { extract as hkdfExtract } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import {
  getEventHash,
  getPublicKey as nobleGetPublicKey,
  verifiedSymbol,
  verifyEvent as nobleVerifyEvent,
  type Event as NostrToolsEvent,
} from "nostr-tools";
import { getConversationKey as nobleGetConversationKey } from "nostr-tools/nip44";

const NIP44_V2_SALT = utf8ToBytes("nip44-v2");
const SECP256K1_ORDER = new Uint8Array([
  0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
  0xff, 0xff, 0xfe, 0xba, 0xae, 0xdc, 0xe6, 0xaf, 0x48, 0xa0, 0x3b, 0xbf, 0xd2,
  0x5e, 0x8c, 0xd0, 0x36, 0x41, 0x41,
]);

export const isValidSecp256k1SecretKey = (bytes: Uint8Array): boolean => {
  if (bytes.length !== 32) return false;
  let [nonZero, less] = [false, false];
  for (let i = 0; i < 32; i++) {
    const b = bytes[i]!;
    if (b !== 0) nonZero = true;
    if (!less) {
      const n = SECP256K1_ORDER[i]!;
      if (b < n) less = true;
      else if (b > n) return false;
    }
  }
  return nonZero && less;
};

export interface NativeEcdh {
  setPrivateKey(privateKey: Uint8Array): void;
  getPublicKey(): Uint8Array;
  computeSecret(otherPublicKey: string, inputEncoding: "hex"): Uint8Array;
}
export type CreateEcdh = (curveName: string) => NativeEcdh;

// react-native-quick-crypto installs OpenSSL createECDH on globalThis.crypto; Hermes avoids ~60ms BigInt ECDH.
const nativeCreateEcdh = (): CreateEcdh | null => {
  const c: unknown = globalThis.crypto;
  const fn: unknown =
    typeof c === "object" && c !== null ? Reflect.get(c, "createECDH") : null;
  return typeof fn === "function" ? (n) => fn.call(c, n) : null;
};

const openEcdh = (
  sk: Uint8Array,
  createEcdh: CreateEcdh | null,
): NativeEcdh | null => {
  if (createEcdh === null) return null;
  const ecdh = createEcdh("secp256k1");
  ecdh.setPrivateKey(sk);
  return ecdh;
};

export const secp256k1PublicKey = (
  sk: Uint8Array,
  createEcdh: CreateEcdh | null = nativeCreateEcdh(),
): string => {
  const pt = openEcdh(sk, createEcdh)?.getPublicKey();
  return pt && pt.length >= 33
    ? bytesToHex(pt.subarray(1, 33))
    : nobleGetPublicKey(sk);
};

export const nip44ConversationKey = (
  sk: Uint8Array,
  pkHex: string,
  createEcdh: CreateEcdh | null = nativeCreateEcdh(),
): Uint8Array => {
  const x = openEcdh(sk, createEcdh)?.computeSecret(`02${pkHex}`, "hex");
  return x?.length === 32
    ? hkdfExtract(sha256, Uint8Array.from(x), NIP44_V2_SALT)
    : nobleGetConversationKey(sk, pkHex);
};

const verifiedSigs = new Map<string, string>();
const hasVerified = (
  e: NostrToolsEvent,
): e is NostrToolsEvent & { [verifiedSymbol]?: boolean } => verifiedSymbol in e;

// Caches verified (id, pubkey, sig) tuples while still recomputing getEventHash on hits to reject tampered payloads.
export const verifyNostrEvent = (
  ev: NostrToolsEvent,
  verify: (ev: NostrToolsEvent) => boolean = nobleVerifyEvent,
): boolean => {
  if (hasVerified(ev) && ev[verifiedSymbol] === true) return true;
  const sigKey = `${ev.pubkey}:${ev.sig}`;
  if (verifiedSigs.get(ev.id) === sigKey) {
    try {
      if (getEventHash(ev) !== ev.id) return false;
      if (Object.isExtensible(ev))
        Object.defineProperty(ev, verifiedSymbol, {
          value: true,
          configurable: true,
          writable: true,
        });
      return true;
    } catch {
      return false;
    }
  }
  if (!verify(ev)) return false;
  if (verifiedSigs.size >= 10_000) {
    const oldest = verifiedSigs.keys().next().value;
    if (oldest !== undefined) verifiedSigs.delete(oldest);
  }
  verifiedSigs.set(ev.id, sigKey);
  return true;
};

export const clearVerifiedEventCache = (): void => verifiedSigs.clear();
