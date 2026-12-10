import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import {
  BEACON_STATES,
  beaconEntry,
  decodeBeaconPacket,
  encodeBeaconPacket,
} from "./beaconCodec";
import beaconVectors from "./beaconVectors.json";

const keyA = hexToBytes("11".repeat(32));
const keyB = hexToBytes("22".repeat(32));

describe("beaconEntry", () => {
  it.each(beaconVectors.vectors)(
    "matches the shared vector for slot $slot, nonce $nonce, state $state",
    ({ beaconKeyHex, slot, nonce, state, entryHex }) => {
      expect(
        bytesToHex(
          beaconEntry(
            hexToBytes(beaconKeyHex),
            slot,
            nonce,
            BEACON_STATES[state],
          ),
        ),
      ).toBe(entryHex);
    },
  );
});

describe("beacon packet", () => {
  it("round-trips entries through encode and decode", () => {
    const entries = [
      beaconEntry(keyA, 7, 3, "buy"),
      beaconEntry(keyB, 7, 3, "nearby"),
    ];
    const bytes = encodeBeaconPacket({ nonce: 3, entries });

    expect(bytes.length).toBe(2 + 3 * entries.length);
    expect(decodeBeaconPacket(bytes)).toEqual({ nonce: 3, entries });
  });
});
