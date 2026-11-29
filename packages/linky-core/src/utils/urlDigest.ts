import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

/** A short, stable name for a URL that does not spell out the URL or what its query carries. */
export const urlDigest = (url: string): string =>
  bytesToHex(sha256(utf8ToBytes(url))).slice(0, 16);
