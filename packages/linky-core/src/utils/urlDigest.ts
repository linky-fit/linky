import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";

/**
 * A short, stable name for a URL that does not spell out the URL or what its
 * query carries; keyed by `salt`, so nobody without it can match a known URL.
 */
export const urlDigest = (url: string, salt: string): string =>
  bytesToHex(hmac(sha256, utf8ToBytes(salt), utf8ToBytes(url))).slice(0, 16);

/** A fresh `urlDigest` salt from the platform's secure random source. */
export const makeUrlDigestSalt = (): string => bytesToHex(randomBytes(16));
