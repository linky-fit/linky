import type { AppOwner, OwnerSecret, ShardOwner } from "@evolu/common";
import {
  createAppOwner,
  createShardOwner,
  Mnemonic,
  mnemonicToOwnerSecret,
  OwnerEncryptionKey,
  OwnerIdBytes,
  ownerIdBytesToOwnerId,
  OwnerWriteKey,
} from "@evolu/common";
import { hmac } from "@noble/hashes/hmac.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";

const mnemonicSecret = (mnemonic: string): OwnerSecret | null => {
  // Evolu's Mnemonic takes only lowercase words split by single spaces.
  const parsed = Mnemonic.fromUnknown(
    mnemonic.normalize("NFKD").trim().toLowerCase().split(/\s+/u).join(" "),
  );
  return parsed.ok ? mnemonicToOwnerSecret(parsed.value) : null;
};

/** The Evolu app owner a BIP-39 mnemonic names; null when the text is not a mnemonic. */
export const appOwnerFromMnemonic = (mnemonic: string): AppOwner | null => {
  const secret = mnemonicSecret(mnemonic);
  return secret === null ? null : createAppOwner(secret);
};

/**
 * The owner a mnemonic names, typed as one this database syncs beside its app
 * owner, as Evolu 7's lanes were; Evolu refuses another app owner.
 */
export const laneOwnerFromMnemonic = (mnemonic: string): ShardOwner | null => {
  const secret = mnemonicSecret(mnemonic);
  return secret === null ? null : createShardOwner(secret);
};

type CreateHmac = (
  algorithm: "sha512",
  key: Uint8Array,
) => { update(message: Uint8Array): { digest(): Uint8Array } };

const isCreateHmac = (value: unknown): value is CreateHmac =>
  typeof value === "function";

// react-native-quick-crypto installs OpenSSL's createHmac on globalThis.crypto,
// about 40 times faster on Hermes than pure JS; web and Node fall back to noble.
export const hmacSha512 = (
  key: Uint8Array,
  message: Uint8Array,
): Uint8Array => {
  const cryptoObj: unknown = globalThis.crypto;
  const createHmac: unknown =
    typeof cryptoObj === "object" && cryptoObj !== null
      ? Reflect.get(cryptoObj, "createHmac")
      : undefined;
  return isCreateHmac(createHmac)
    ? new Uint8Array(createHmac("sha512", key).update(message).digest())
    : hmac(sha512, key, message);
};

const slip21MasterKey = utf8ToBytes("Symmetric key seed");

const slip21Child = (node: Uint8Array, label: string | number): Uint8Array =>
  hmacSha512(node.subarray(0, 32), utf8ToBytes(`\0${label}`));

const slip21 = (
  seed: Uint8Array,
  labels: ReadonlyArray<string | number>,
): Uint8Array => labels.reduce(slip21Child, hmacSha512(slip21MasterKey, seed));

/**
 * Evolu's `createShardOwner` (SLIP-21 over HMAC-SHA512), byte for byte, with
 * the node every owner key shares derived once instead of three times.
 */
export const shardOwnerFromSecret = (secret: Uint8Array): ShardOwner => {
  const evolu = slip21(secret, ["Evolu"]);
  const key = (label: string) => slip21Child(evolu, label).slice(32);
  return {
    type: "ShardOwner",
    id: ownerIdBytesToOwnerId(
      OwnerIdBytes.orThrow(key("OwnerIdBytes").slice(0, 16)),
    ),
    encryptionKey: OwnerEncryptionKey.orThrow(key("OwnerEncryptionKey")),
    writeKey: OwnerWriteKey.orThrow(key("OwnerWriteKey").slice(0, 16)),
  };
};

/** Evolu's `deriveShardOwner`, byte for byte. */
export const deriveShardOwner = (
  appOwner: AppOwner,
  path: ReadonlyArray<string | number>,
): ShardOwner =>
  shardOwnerFromSecret(slip21(appOwner.encryptionKey, path).subarray(32));
