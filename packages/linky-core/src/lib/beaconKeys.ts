import * as LSTR from "@linky-fit/linkstr";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { Schema } from "effect";
import { readKvJson, writeKvJson } from "../utils/storage";
export const BEACON_KEYS_STORAGE_KEY = "linky.beacon.keys.v1";
const H64 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const Cache = Schema.NullOr(
  Schema.Struct({ owner: H64, keys: Schema.Record(H64, H64) }),
);
export const deriveBeaconKeyHex = (
  sk: LSTR.NostrSecretKey,
  peer: LSTR.Pubkey,
): string =>
  bytesToHex(
    hkdf(
      sha256,
      LSTR.deriveConversationKey(sk, peer),
      new Uint8Array(0),
      utf8ToBytes("linky-beacon-v1"),
      32,
    ),
  );
export const beaconKeysFor = (
  kv: KeyValueStorage,
  sk: LSTR.NostrSecretKey,
  peers: ReadonlyArray<LSTR.Pubkey>,
): ReadonlyMap<LSTR.Pubkey, string> => {
  const owner = LSTR.derivePubkey(sk);
  const cached = readKvJson(kv, BEACON_KEYS_STORAGE_KEY, Cache, null);
  const known = new Map(
    cached?.owner === owner ? Object.entries(cached.keys) : [],
  );
  const keys = new Map(
    peers.map((p) => [p, known.get(p) ?? deriveBeaconKeyHex(sk, p)]),
  );
  const next = { owner, keys: Object.fromEntries(keys) };
  if (JSON.stringify(next) !== JSON.stringify(cached))
    writeKvJson(kv, BEACON_KEYS_STORAGE_KEY, next);
  return keys;
};
