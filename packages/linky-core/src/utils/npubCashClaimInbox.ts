import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { KeyValuePort } from "../platform/ports";

/**
 * Tokens Linky's npub.cash server handed out, each only once: kept on this
 * device from the claim until a receive settles them, so a receive that never
 * got its turn, or a tab closed mid-receive, loses nothing.
 * Each token is its own entry, so tabs adding and removing tokens at once
 * never write over each other's. An entry's key is its token's SHA-256,
 * since diagnostics list storage keys and a token is spendable.
 */
const entryPrefix = (inboxKey: string): string => `${inboxKey}.`;

const entryKey = (inboxKey: string, token: string): string =>
  entryPrefix(inboxKey) + bytesToHex(sha256(utf8ToBytes(token)));

export const hasClaimInboxEntry = (
  kv: KeyValuePort,
  inboxKey: string,
  token: string,
): boolean => kv.getItem(entryKey(inboxKey, token)) === token;

export const readClaimInbox = (
  kv: KeyValuePort,
  inboxKey: string,
): readonly string[] =>
  kv
    .keys()
    .filter((key) => key.startsWith(entryPrefix(inboxKey)))
    .flatMap((key) => kv.getItem(key) || []);

/** Returns the tokens storage refused, which the inbox does not keep. */
export const addToClaimInbox = (
  kv: KeyValuePort,
  inboxKey: string,
  tokens: readonly string[],
): readonly string[] =>
  tokens.filter((token) => !kv.trySetItem(entryKey(inboxKey, token), token));

export const removeFromClaimInbox = (
  kv: KeyValuePort,
  inboxKey: string,
  token: string,
): void => {
  kv.removeItem(entryKey(inboxKey, token));
};
