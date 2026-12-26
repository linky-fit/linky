import { extract as hkdfExtract } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import {
  finalizeEvent,
  getEventHash,
  getPublicKey as nobleGetPublicKey,
  verifiedSymbol,
  verifyEvent as nobleVerifyEvent,
} from "nostr-tools";
import type { Event as NostrToolsEvent, EventTemplate } from "nostr-tools";
import { getConversationKey as nobleGetConversationKey } from "nostr-tools/nip44";

const NIP44_V2_SALT = utf8ToBytes("nip44-v2");

// secp256k1 curve order n, big-endian.
const SECP256K1_ORDER = new Uint8Array([
  0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
  0xff, 0xff, 0xfe, 0xba, 0xae, 0xdc, 0xe6, 0xaf, 0x48, 0xa0, 0x3b, 0xbf, 0xd2,
  0x5e, 0x8c, 0xd0, 0x36, 0x41, 0x41,
]);

/** Whether `bytes` is a valid 32-byte secp256k1 scalar in `[1, n - 1]`. */
export const isValidSecp256k1SecretKey = (bytes: Uint8Array): boolean => {
  if (bytes.length !== 32) return false;
  let nonZero = false;
  let lessThanOrder = false;
  for (let i = 0; i < 32; i++) {
    const b = bytes[i]!;
    if (b !== 0) nonZero = true;
    if (!lessThanOrder) {
      const n = SECP256K1_ORDER[i]!;
      if (b < n) lessThanOrder = true;
      else if (b > n) return false;
    }
  }
  return nonZero && lessThanOrder;
};

export interface NativeEcdh {
  setPrivateKey(privateKey: Uint8Array): void;
  getPublicKey(): Uint8Array;
  computeSecret(otherPublicKey: string, inputEncoding: "hex"): Uint8Array;
}

export type CreateEcdh = (curveName: string) => NativeEcdh;

const isCreateEcdh = (value: unknown): value is CreateEcdh =>
  typeof value === "function";

// react-native-quick-crypto installs OpenSSL's createECDH on globalThis.crypto;
// web and Node use WebCrypto without it and fall back to nostr-tools.
const nativeCreateEcdh = (): CreateEcdh | null => {
  const cryptoObj: unknown = globalThis.crypto;
  if (typeof cryptoObj !== "object" || cryptoObj === null) return null;
  const candidate: unknown = Reflect.get(cryptoObj, "createECDH");
  return isCreateEcdh(candidate) ? candidate : null;
};

/**
 * secp256k1 x-only public key (64 lowercase hex chars). Uses OpenSSL ECDH when
 * available (react-native-quick-crypto on Hermes, where pure-JS BigInt takes
 * ~60 ms per call), falling back to nostr-tools.
 */
export const secp256k1PublicKey = (
  secretKey: Uint8Array,
  createEcdh: CreateEcdh | null = nativeCreateEcdh(),
): string => {
  if (createEcdh !== null) {
    const ecdh = createEcdh("secp256k1");
    ecdh.setPrivateKey(secretKey);
    const point = ecdh.getPublicKey();
    // Uncompressed is 0x04 || X(32) || Y(32); compressed is 0x02|0x03 || X(32).
    if (point.length >= 33) return bytesToHex(point.subarray(1, 33));
  }
  return nobleGetPublicKey(secretKey);
};

/**
 * NIP-44 v2 conversation key: HKDF-Extract(salt="nip44-v2", ikm=ECDH_x(priv, 02||pub)).
 * Uses OpenSSL ECDH when available on Hermes, falling back to nostr-tools.
 */
export const nip44ConversationKey = (
  secretKey: Uint8Array,
  pubkeyHex: string,
  createEcdh: CreateEcdh | null = nativeCreateEcdh(),
): Uint8Array => {
  if (createEcdh !== null) {
    const ecdh = createEcdh("secp256k1");
    ecdh.setPrivateKey(secretKey);
    const sharedX = ecdh.computeSecret(`02${pubkeyHex}`, "hex");
    if (sharedX.length === 32) {
      // Copy into a plain Uint8Array so @noble/hashes accepts Buffer subclasses.
      return hkdfExtract(sha256, Uint8Array.from(sharedX), NIP44_V2_SALT);
    }
  }
  return nobleGetConversationKey(secretKey, pubkeyHex);
};

export interface SchnorrBackend {
  verify(signature: string, id: string, pubkey: string): boolean;
  sign(id: string, secretKey: Uint8Array): string;
}

let native: SchnorrBackend | undefined;

/** Install a trusted local BIP-340 implementation at startup, before opening relays. */
export function installSchnorrBackend(backend: SchnorrBackend) {
  native ??= backend;
}

export function signNostrEvent(
  template: EventTemplate,
  secretKey: Uint8Array,
): NostrToolsEvent {
  if (native) {
    const event = { ...template, pubkey: secp256k1PublicKey(secretKey) };
    const id = getEventHash(event);
    try {
      const sig = native.sign(id, secretKey);
      if (native.verify(sig, id, event.pubkey)) return { ...event, id, sig };
    } catch {
      // A missing native library must not disable signing on this device.
    }
  }
  return finalizeEvent(template, secretKey);
}

function verifySignature(event: NostrToolsEvent) {
  if (!native) return nobleVerifyEvent(event);
  try {
    return (
      /^[a-f0-9]{128}$/i.test(event.sig) &&
      /^[a-f0-9]{64}$/.test(event.pubkey) &&
      getEventHash(event) === event.id &&
      native.verify(event.sig, event.id, event.pubkey) === true
    );
  } catch {
    return nobleVerifyEvent(event);
  }
}

const MAX_VERIFIED_EVENTS = 10_000;
// Maps verified event.id -> `${pubkey}:${sig}` so cross-relay duplicates and
// post-resume replays skip repeated BIP-340 Schnorr checks (~100 ms on Hermes).
const verifiedEventSignatures = new Map<string, string>();

const hasVerifiedFlag = (
  event: NostrToolsEvent,
): event is NostrToolsEvent & { [verifiedSymbol]?: boolean } =>
  verifiedSymbol in event;

/**
 * Verifies a Nostr event's id hash and BIP-340 signature, caching verified
 * `(id, pubkey, sig)` tuples across relay duplicates and app resumes. A cached
 * match still recomputes SHA-256 (`getEventHash`) so tampered content with a
 * reused id is always rejected.
 */
export const verifyNostrEvent = (
  event: NostrToolsEvent,
  verify: (event: NostrToolsEvent) => boolean = verifySignature,
): boolean => {
  if (hasVerifiedFlag(event) && event[verifiedSymbol] === true) return true;
  const sigKey = `${event.pubkey}:${event.sig}`;
  if (verifiedEventSignatures.get(event.id) === sigKey) {
    try {
      if (getEventHash(event) === event.id) {
        if (Object.isExtensible(event)) {
          Object.defineProperty(event, verifiedSymbol, {
            value: true,
            configurable: true,
            writable: true,
          });
        }
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }
  const valid = verify(event);
  if (valid) {
    if (verifiedEventSignatures.size >= MAX_VERIFIED_EVENTS) {
      const oldest = verifiedEventSignatures.keys().next().value;
      if (oldest !== undefined) verifiedEventSignatures.delete(oldest);
    }
    verifiedEventSignatures.set(event.id, sigKey);
  }
  return valid;
};

/** Clears the in-memory verified-signature cache; for tests. */
export const clearVerifiedEventCache = (): void => {
  verifiedEventSignatures.clear();
};

// decrypt rejects a payload shorter than 132 characters or outside base64
// before it reads the key, which costs an ECDH to derive per candidate.
export const mayBeNip44Payload = (payload: string): boolean =>
  payload.length >= 132 && /^[A-Za-z0-9+/]+={0,2}$/.test(payload);
