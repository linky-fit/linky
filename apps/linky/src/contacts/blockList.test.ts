// @vitest-environment jsdom
import {
  EventId,
  FetchedMuteList,
  MuteListChange,
  UnixSeconds,
  type Pubkey,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  isBlockedPubkey,
  mergeMuteList,
  readBlockChanges,
  readBlockList,
  type BlockChange,
} from "@linky-fit/linky-core/lib/blockList";
import { BLOCKED_NOSTR_PUBKEYS_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { localStorageKv } from "../platform/browserStorage.web";

const [alice, bob] = [makeIdentity(), makeIdentity()];
const muteList = (
  pubkeys: ReadonlyArray<Pubkey>,
  createdAt: number,
  changes: ReadonlyArray<MuteListChange> = [],
) =>
  new FetchedMuteList({
    eventId: EventId.make("e".repeat(64)),
    pubkeys,
    changes,
    createdAt: UnixSeconds.make(createdAt),
  });

describe("blockList", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({ now: 1_000_000 });
  });
  afterEach(() => vi.useRealTimers());

  it("dates legacy mute lists by signed time and preserves pending blocks over newer unblocks", () => {
    const m1 = mergeMuteList(
      new Map<Pubkey, BlockChange>([
        [alice.pubkey, { blocked: false, at: 120 }],
        [bob.pubkey, { blocked: false, at: 300 }],
      ]),
      muteList([alice.pubkey, bob.pubkey], 200),
    );
    expect(m1.blockList).toEqual([alice.pubkey]);
    expect(m1.publish).toBe(true);

    const m2 = mergeMuteList(
      new Map<Pubkey, BlockChange>([
        [alice.pubkey, { blocked: true, at: 100, pending: true }],
      ]),
      muteList([], 220, [
        new MuteListChange({
          pubkey: alice.pubkey,
          muted: false,
          at: UnixSeconds.make(220),
        }),
      ]),
    );
    expect(m2.blockList).toEqual([alice.pubkey]);
    expect(m2.changes.get(alice.pubkey)).toEqual({
      blocked: true,
      at: 221,
      pending: true,
    });
    expect(m2.publish).toBe(true);
  });

  it("reads stored entries as normalized pubkeys", () => {
    localStorage.setItem(
      BLOCKED_NOSTR_PUBKEYS_STORAGE_KEY,
      JSON.stringify([alice.pubkey.toUpperCase(), "not-a-pubkey"]),
    );
    expect(readBlockList(localStorageKv)).toEqual([alice.pubkey]);
    expect(isBlockedPubkey(localStorageKv, alice.pubkey)).toBe(true);
    expect(readBlockChanges(localStorageKv).get(alice.pubkey)).toEqual({
      blocked: true,
      at: 0,
    });
  });
});
