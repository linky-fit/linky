import type { Pubkey } from "@linky-fit/linkstr";
import { Option, Schema } from "effect";
import type { KeyValuePort } from "../platform/ports";
import { PositiveFiniteNumber } from "../utils/schema";

/** How far this identity has reported reading each peer's messages, by peer pubkey. */
export interface SentSeenReceipts {
  readonly entries: () => ReadonlyArray<readonly [string, number]>;
  /** Raises the peer's position to `seenUpToSec`; false when the device did not store it. */
  readonly record: (peerPubkey: string, seenUpToSec: number) => boolean;
}

/**
 * The seen receipts this device is sending, by client id: each resolves once
 * its send settles, to whether its outcome is kept for good.
 */
export type OwnSeenReceiptSends = Map<string, Promise<boolean>>;

export const sentSeenReceiptsKey = (pubkey: Pubkey): string =>
  `linky.seen_receipts_sent.${pubkey}`;

const decodePositions = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, PositiveFiniteNumber)),
);

/**
 * The seen receipts this identity sent, or saw echoed from another of its
 * devices, as one JSON object in device-local `kv`, so a start knows what the
 * peers already have before the inbox replays the echoes.
 */
export const kvSentSeenReceipts = (
  kv: KeyValuePort,
  pubkey: Pubkey,
): SentSeenReceipts => {
  const key = sentSeenReceiptsKey(pubkey);
  const read = (): Readonly<Record<string, number>> =>
    Option.getOrElse(decodePositions(kv.getItem(key) ?? ""), () => ({}));
  return {
    entries: () => Object.entries(read()),
    record: (peerPubkey, seenUpToSec) => {
      const positions = read();
      if ((positions[peerPubkey] ?? 0) >= seenUpToSec) return true;
      return kv.trySetItem(
        key,
        JSON.stringify({ ...positions, [peerPubkey]: seenUpToSec }),
      );
    },
  };
};
