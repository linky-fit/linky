import { derivePubkey, NostrSecretKey } from "@linky-fit/linkstr";
import { describe, expect, it } from "vitest";
import { memoryKv } from "../testing/appRegistry";
import {
  BEACON_KEYS_STORAGE_KEY,
  beaconKeysFor,
  deriveBeaconKeyHex,
} from "./beaconKeys";

const secret = (n: number) => NostrSecretKey.make(new Uint8Array(32).fill(n));
const aliceSecret = secret(1);
const bobSecret = secret(2);
const carolSecret = secret(3);
const ALICE_BOB_KEY =
  "23d5a14bd6b62a595cf4223886a00dec8d619588cd9198d9770b360d597112f3";

describe("beaconKeys", () => {
  it("derives symmetric pinned keys and discards another owner's cache", () => {
    const alice = derivePubkey(aliceSecret);
    const bob = derivePubkey(bobSecret);
    const carol = derivePubkey(carolSecret);
    expect(deriveBeaconKeyHex(aliceSecret, bob)).toBe(ALICE_BOB_KEY);
    expect(deriveBeaconKeyHex(bobSecret, alice)).toBe(ALICE_BOB_KEY);

    const { kv } = memoryKv();
    kv.setItem(
      BEACON_KEYS_STORAGE_KEY,
      JSON.stringify({ owner: carol, keys: { [bob]: "0".repeat(64) } }),
    );
    expect(beaconKeysFor(kv, aliceSecret, [bob]).get(bob)).toBe(ALICE_BOB_KEY);
    expect(JSON.parse(kv.getItem(BEACON_KEYS_STORAGE_KEY) ?? "null")).toEqual({
      owner: alice,
      keys: { [bob]: ALICE_BOB_KEY },
    });
  });
});
