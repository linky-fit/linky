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
  const parsed = Mnemonic.fromUnknown(
    mnemonic.normalize("NFKD").trim().toLowerCase().split(/\s+/u).join(" "),
  );
  return parsed.ok ? mnemonicToOwnerSecret(parsed.value) : null;
};

export const appOwnerFromMnemonic = (mnemonic: string): AppOwner | null => {
  const secret = mnemonicSecret(mnemonic);
  return secret === null ? null : createAppOwner(secret);
};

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

// react-native-quick-crypto installs OpenSSL's createHmac on globalThis.crypto.
const hmacSha512 = (): ((key: Uint8Array, msg: Uint8Array) => Uint8Array) => {
  const c: unknown = globalThis.crypto;
  const fn: unknown =
    typeof c === "object" && c !== null
      ? Reflect.get(c, "createHmac")
      : undefined;
  return isCreateHmac(fn)
    ? (key, msg) => new Uint8Array(fn("sha512", key).update(msg).digest())
    : (key, msg) => hmac(sha512, key, msg);
};

const slip21MasterKey = utf8ToBytes("Symmetric key seed");

export const deriveShardOwner = (
  appOwner: AppOwner,
  path: ReadonlyArray<string | number>,
): ShardOwner => {
  const mac = hmacSha512();
  const child = (node: Uint8Array, label: string | number) =>
    mac(node.subarray(0, 32), utf8ToBytes(`\0${label}`));
  const slip21 = (seed: Uint8Array, labels: ReadonlyArray<string | number>) =>
    labels.reduce(child, mac(slip21MasterKey, seed));
  const evolu = slip21(slip21(appOwner.encryptionKey, path).subarray(32), [
    "Evolu",
  ]);
  const key = (label: string) => child(evolu, label).slice(32);
  return {
    type: "ShardOwner",
    id: ownerIdBytesToOwnerId(
      OwnerIdBytes.orThrow(key("OwnerIdBytes").slice(0, 16)),
    ),
    encryptionKey: OwnerEncryptionKey.orThrow(key("OwnerEncryptionKey")),
    writeKey: OwnerWriteKey.orThrow(key("OwnerWriteKey").slice(0, 16)),
  };
};
