import { Pubkey } from "@linky-fit/linkstr";
import { getPublicKey } from "nostr-tools";
import { describe, expect, it } from "vitest";
import { memoryKv } from "../testing/appRegistry";
import { createSecretKey } from "../testing/nostrKeys";
import { kvSentSeenReceipts, sentSeenReceiptsKey } from "./sentSeenReceipts";

const me = Pubkey.make(getPublicKey(createSecretKey(1)));
const alice = getPublicKey(createSecretKey(2));
const bob = getPublicKey(createSecretKey(3));

describe("kvSentSeenReceipts", () => {
  it("keeps each peer's windows, merged, across instances, under the identity's key", () => {
    const { items, kv } = memoryKv();
    const sent = kvSentSeenReceipts(kv, me);

    expect(sent.record(alice, { sinceSec: 100, seenUpToSec: 200 })).toBe(true);
    expect(sent.record(bob, { sinceSec: 50, seenUpToSec: 100 })).toBe(true);
    expect(sent.record(alice, { sinceSec: 150, seenUpToSec: 250 })).toBe(true);
    expect(sent.record(alice, { sinceSec: 10, seenUpToSec: 20 })).toBe(true);

    const again = kvSentSeenReceipts(kv, me);
    expect(again.windowsOf(alice)).toEqual([
      { sinceSec: 10, seenUpToSec: 20 },
      { sinceSec: 100, seenUpToSec: 250 },
    ]);
    expect(again.windowsOf(bob)).toEqual([{ sinceSec: 50, seenUpToSec: 100 }]);
    expect([...items.keys()]).toEqual([`linky.seen_receipts_sent.${me}`]);
  });

  it("reads a position kept as a bare number as reaching that far and covering nothing", () => {
    const { kv } = memoryKv({
      [sentSeenReceiptsKey(me)]: JSON.stringify({ [alice]: 200 }),
    });
    const sent = kvSentSeenReceipts(kv, me);

    expect(sent.windowsOf(alice)).toEqual([
      { sinceSec: 200, seenUpToSec: 200 },
    ]);
    sent.record(alice, { sinceSec: 100, seenUpToSec: 150 });
    expect(kvSentSeenReceipts(kv, me).windowsOf(alice)).toEqual([
      { sinceSec: 100, seenUpToSec: 150 },
      { sinceSec: 200, seenUpToSec: 200 },
    ]);
  });

  it("reports a window the device could not store and still counts it for the session", () => {
    const { kv } = memoryKv();
    const sent = kvSentSeenReceipts({ ...kv, trySetItem: () => false }, me);
    const window = { sinceSec: 100, seenUpToSec: 200 };

    expect(sent.record(alice, window)).toBe(false);
    expect(sent.record(alice, window)).toBe(false);
    expect(sent.windowsOf(alice)).toEqual([window]);
  });

  it("starts empty from an unreadable value", () => {
    const { kv } = memoryKv({ [sentSeenReceiptsKey(me)]: '{"x":"no"}' });

    expect(kvSentSeenReceipts(kv, me).windowsOf("x")).toEqual([]);
  });
});
