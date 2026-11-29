import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";

/**
 * A short, stable name for a value that does not spell it out; keyed by
 * `salt`, so nobody without it can match a known value.
 */
export const saltedDigest = (value: string, salt: string): string =>
  bytesToHex(hmac(sha256, utf8ToBytes(salt), utf8ToBytes(value))).slice(0, 16);

/** A fresh `saltedDigest` salt from the platform's secure random source. */
export const makeDigestSalt = (): string => bytesToHex(randomBytes(16));
