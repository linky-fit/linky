import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";

export const BEACON_STATES = ["nearby", "buy", "sell"] as const;
export type BeaconState = (typeof BEACON_STATES)[number];

export const beaconEntry = (
  beaconKey: Uint8Array,
  slot: number,
  nonce: number,
  state: BeaconState,
): Uint8Array => {
  const msg = new Uint8Array(5);
  new DataView(msg.buffer).setUint32(0, slot);
  msg[4] = nonce;
  const h = hmac(sha256, beaconKey, msg);
  return Uint8Array.of(h[0], h[1], BEACON_STATES.indexOf(state) ^ h[2]);
};

export const encodeBeaconPacket = ({
  nonce,
  entries,
}: {
  readonly nonce: number;
  readonly entries: ReadonlyArray<Uint8Array>;
}) => Uint8Array.of(1, nonce, ...entries.flatMap((e) => [...e]));

export const decodeBeaconPacket = (
  bytes: Uint8Array,
): {
  readonly nonce: number;
  readonly entries: ReadonlyArray<Uint8Array>;
} | null => {
  if (bytes.length < 2 || bytes[0] !== 1 || (bytes.length - 2) % 3 !== 0)
    return null;
  const entries: Uint8Array[] = [];
  for (let at = 2; at < bytes.length; at += 3)
    entries.push(bytes.slice(at, at + 3));
  return { nonce: bytes[1], entries };
};
