import type { Pubkey } from "@linky-fit/linkstr";
import { Option, Schema } from "effect";
import type { KeyValuePort } from "../platform/ports";
import { PositiveFiniteNumber as Pos } from "../utils/schema";
import { mergeSeenWindow, type SeenWindow } from "./observedReadState";
export interface SentSeenReceipts {
  readonly windowsOf: (peer: string) => ReadonlyArray<SeenWindow>;
  readonly record: (peer: string, win: SeenWindow) => boolean;
}
const decPos = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Record(
      Schema.String,
      Schema.Union([Pos, Schema.Array(Schema.Tuple([Pos, Pos]))]),
    ),
  ),
);
export const kvSentSeenReceipts = (
  kv: KeyValuePort,
  pk: Pubkey,
): SentSeenReceipts => {
  const key = `linky.seen_receipts_sent.${pk}`;
  const raw = Option.getOrElse(decPos(kv.getItem(key) ?? ""), () => ({}));
  const wins = new Map<string, ReadonlyArray<SeenWindow>>(
    Object.entries(raw).map(([p, v]) => [
      p,
      typeof v === "number"
        ? [{ sinceSec: v, seenUpToSec: v }]
        : v.map(([sinceSec, seenUpToSec]) => ({ sinceSec, seenUpToSec })),
    ]),
  );
  let stored = true;
  return {
    windowsOf: (peer) => wins.get(peer) ?? [],
    record: (peer, win) => {
      const before = wins.get(peer) ?? [];
      const after = mergeSeenWindow(before, win);
      if (JSON.stringify(after) === JSON.stringify(before)) return stored;
      wins.set(peer, after);
      const out = Object.fromEntries(
        [...wins].map(([p, ws]) => [
          p,
          ws.map((w) => [w.sinceSec, w.seenUpToSec]),
        ]),
      );
      return (stored = kv.trySetItem(key, JSON.stringify(out)));
    },
  };
};
