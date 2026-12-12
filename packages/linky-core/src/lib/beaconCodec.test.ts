import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import {
  BEACON_STATES,
  beaconEntry,
  decodeBeaconPacket,
  encodeBeaconPacket,
} from "./beaconCodec";
import beaconVectors from "./beaconVectors.json";

describe("beaconCodec", () => {
  it.each(beaconVectors.vectors)(
    "vector slot=$slot nonce=$nonce state=$state",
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

  it("round-trips packets", () => {
    const entries = [
      beaconEntry(hexToBytes("11".repeat(32)), 7, 3, "buy"),
      beaconEntry(hexToBytes("22".repeat(32)), 7, 3, "nearby"),
    ];
    const bytes = encodeBeaconPacket({ nonce: 3, entries });
    expect(bytes.length).toBe(2 + 3 * entries.length);
    expect(decodeBeaconPacket(bytes)).toEqual({ nonce: 3, entries });
  });
});
