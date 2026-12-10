// @vitest-environment jsdom
import {
  EventId,
  FetchedMuteList,
  MuteListChange,
  UnixSeconds,
  type Pubkey,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BLOCKED_NOSTR_PUBKEYS_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import {
  isBlockedPubkey,
  mergeMuteList,
  readBlockChanges,
  readBlockList,
  type BlockChange,
} from "@linky-fit/linky-core/lib/blockList";
import { localStorageKv } from "../platform/browserStorage.web";

const [alice, bob] = [makeIdentity(), makeIdentity()];

const change = (pubkey: Pubkey, muted: boolean, at: number) =>
  new MuteListChange({ pubkey, muted, at: UnixSeconds.make(at) });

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

const local = (...entries: Array<[Pubkey, BlockChange]>) => new Map(entries);

describe("mergeMuteList", () => {
  it("dates the entries of a list without timed changes when it was signed", () => {
    const merge = mergeMuteList(
      local(
        [alice.pubkey, { blocked: false, at: 120 }],
        [bob.pubkey, { blocked: false, at: 300 }],
      ),
      muteList([alice.pubkey, bob.pubkey], 200),
    );
    expect(merge.blockList).toEqual([alice.pubkey]);
    expect(merge.publish).toBe(true);
  });

  it("keeps a pending block over an unblock a clock running ahead dated later", () => {
    const merge = mergeMuteList(
      local([alice.pubkey, { blocked: true, at: 100, pending: true }]),
      muteList([], 220, [change(alice.pubkey, false, 220)]),
    );
    expect(merge.blockList).toEqual([alice.pubkey]);
    expect(merge.changes.get(alice.pubkey)).toEqual({
      blocked: true,
      at: 221,
      pending: true,
    });
    expect(merge.publish).toBe(true);
  });
});

describe("block list storage", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({ now: 1_000_000 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads stored entries as normalized pubkeys, older blocks without a time", () => {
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
