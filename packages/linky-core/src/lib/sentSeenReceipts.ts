import type { Pubkey } from "@linky-fit/linkstr";
import { Option, Schema } from "effect";
import type { KeyValuePort } from "../platform/ports";
import { PositiveFiniteNumber } from "../utils/schema";
import { mergeSeenWindow, type SeenWindow } from "./observedReadState";

/** The windows of the seen receipts this identity sent each peer, by peer pubkey. */
export interface SentSeenReceipts {
  readonly windowsOf: (peerPubkey: string) => ReadonlyArray<SeenWindow>;
  /** Adds a window the peer got; false when the device did not store it. */
  readonly record: (peerPubkey: string, window: SeenWindow) => boolean;
}

export const SENT_SEEN_RECEIPTS_KEY_PREFIX = "linky.seen_receipts_sent.";

export const sentSeenReceiptsKey = (pubkey: Pubkey): string =>
  `${SENT_SEEN_RECEIPTS_KEY_PREFIX}${pubkey}`;

const StoredWindow = Schema.Tuple([PositiveFiniteNumber, PositiveFiniteNumber]);

/** A bare number is a position kept before windows were: its since is unknown, so it covers nothing below itself. */
const decodePositions = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Record(
      Schema.String,
      Schema.Union([PositiveFiniteNumber, Schema.Array(StoredWindow)]),
    ),
  ),
);

const windowsOfStored = (
  stored: number | ReadonlyArray<readonly [number, number]>,
): ReadonlyArray<SeenWindow> =>
  typeof stored === "number"
    ? [{ sinceSec: stored, seenUpToSec: stored }]
    : stored.map(([sinceSec, seenUpToSec]) => ({ sinceSec, seenUpToSec }));

/**
 * The seen receipts this identity sent, or saw echoed from another of its
 * devices, as one JSON object in device-local `kv`, so a start knows what the
 * peers already have before the inbox replays the echoes. Windows the device
 * failed to store still count for the rest of the session. One instance per
 * identity, since each writes the whole object.
 */
export const kvSentSeenReceipts = (
  kv: KeyValuePort,
  pubkey: Pubkey,
): SentSeenReceipts => {
  const key = sentSeenReceiptsKey(pubkey);
  const windows = new Map(
    Object.entries(
      Option.getOrElse(decodePositions(kv.getItem(key) ?? ""), () => ({})),
    ).map(([peer, stored]) => [peer, windowsOfStored(stored)]),
  );
  let stored = true;
  return {
    windowsOf: (peerPubkey) => windows.get(peerPubkey) ?? [],
    record: (peerPubkey, window) => {
      const before = windows.get(peerPubkey) ?? [];
      const after = mergeSeenWindow(before, window);
      if (JSON.stringify(after) === JSON.stringify(before)) return stored;
      windows.set(peerPubkey, after);
      stored = kv.trySetItem(
        key,
        JSON.stringify(
          Object.fromEntries(
            [...windows].map(([peer, peerWindows]) => [
              peer,
              peerWindows.map(({ sinceSec, seenUpToSec }) => [
                sinceSec,
                seenUpToSec,
              ]),
            ]),
          ),
        ),
      );
      return stored;
    },
  };
};
