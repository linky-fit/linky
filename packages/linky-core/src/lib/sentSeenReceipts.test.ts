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
  it("keeps each peer's newest position across instances, under the identity's key", () => {
    const { items, kv } = memoryKv();
    const sent = kvSentSeenReceipts(kv, me);

    expect(sent.record(alice, 200)).toBe(true);
    expect(sent.record(bob, 100)).toBe(true);
    expect(sent.record(alice, 150)).toBe(true);

    expect(kvSentSeenReceipts(kv, me).entries()).toEqual([
      [alice, 200],
      [bob, 100],
    ]);
    expect([...items.keys()]).toEqual([`linky.seen_receipts_sent.${me}`]);
  });

  it("reports a position the device could not store", () => {
    const { kv } = memoryKv();
    const sent = kvSentSeenReceipts({ ...kv, trySetItem: () => false }, me);

    expect(sent.record(alice, 200)).toBe(false);
  });

  it("starts empty from an unreadable value", () => {
    const { kv } = memoryKv({ [sentSeenReceiptsKey(me)]: '{"x":"no"}' });

    expect(kvSentSeenReceipts(kv, me).entries()).toEqual([]);
  });
});
