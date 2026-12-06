import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { boundedMemo } from "./boundedMemo";

const digestByKey = boundedMemo((key: string): string => {
  const split = key.indexOf("\0");
  const salt = key.slice(0, split);
  const value = key.slice(split + 1);
  return bytesToHex(hmac(sha256, utf8ToBytes(salt), utf8ToBytes(value))).slice(
    0,
    16,
  );
}, 10_000);

/**
 * A short, stable name for a value that does not spell it out; keyed by
 * `salt`, so nobody without it can match a known value.
 */
export const saltedDigest = (value: string, salt: string): string =>
  digestByKey(`${salt}\0${value}`);

/** A fresh `saltedDigest` salt from the platform's secure random source. */
export const makeDigestSalt = (): string => bytesToHex(randomBytes(16));
