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
  adoptMuteList,
  blockPubkey,
  isBlockedPubkey,
  mergeMuteList,
  readBlockChanges,
  readBlockList,
  toMuteListChanges,
  unblockPubkey,
  type BlockChange,
} from "@linky-fit/linky-core/lib/blockList";
import { localStorageKv } from "../platform/browserStorage.web";

const [alice, bob, carol] = [makeIdentity(), makeIdentity(), makeIdentity()];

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
  it("keeps every block from either side and publishes the union", () => {
    const merge = mergeMuteList(
      local([carol.pubkey, { blocked: true, at: 50 }]),
      muteList([bob.pubkey], 100),
    );
    expect(new Set(merge.blockList)).toEqual(
      new Set([bob.pubkey, carol.pubkey]),
    );
    expect(merge.added).toEqual([bob.pubkey]);
    expect(merge.publish).toBe(true);
  });

  it("publishes the local changes when every relay answered without a list", () => {
    expect(
      mergeMuteList(local([alice.pubkey, { blocked: true, at: 50 }]), null)
        .publish,
    ).toBe(true);
    expect(mergeMuteList(local(), null).publish).toBe(false);
  });

  it("publishes a local unblock over the block it replaces", () => {
    const merge = mergeMuteList(
      local([alice.pubkey, { blocked: false, at: 120 }]),
      muteList([alice.pubkey], 100, [change(alice.pubkey, true, 90)]),
    );
    expect(merge.blockList).toEqual([]);
    expect(merge.publish).toBe(true);
  });

  it("adopts a later unblock from another device", () => {
    const merge = mergeMuteList(
      local([alice.pubkey, { blocked: true, at: 90 }]),
      muteList([], 130, [change(alice.pubkey, false, 120)]),
    );
    expect(merge.blockList).toEqual([]);
    expect(merge.removed).toEqual([alice.pubkey]);
    expect(merge.publish).toBe(false);
  });

  it("keeps a block that a concurrently published list never saw", () => {
    const merge = mergeMuteList(
      local([alice.pubkey, { blocked: true, at: 101 }]),
      muteList([bob.pubkey], 101, [change(bob.pubkey, true, 101)]),
    );
    expect(new Set(merge.blockList)).toEqual(
      new Set([alice.pubkey, bob.pubkey]),
    );
    expect(merge.removed).toEqual([]);
    expect(merge.publish).toBe(true);
  });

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

  it("dates a change after the one it replaces when the clock runs behind", () => {
    adoptMuteList(
      localStorageKv,
      muteList([alice.pubkey], 5_000, [change(alice.pubkey, true, 5_000)]),
    );
    unblockPubkey(localStorageKv, alice.pubkey);
    expect(readBlockChanges(localStorageKv).get(alice.pubkey)).toEqual({
      blocked: false,
      at: 5_001,
      pending: true,
    });
  });

  it("keeps a change pending until a merged list holds it", () => {
    blockPubkey(localStorageKv, alice.pubkey);
    expect(readBlockChanges(localStorageKv).get(alice.pubkey)?.pending).toBe(
      true,
    );
    adoptMuteList(localStorageKv, muteList([], 900));
    expect(readBlockChanges(localStorageKv).get(alice.pubkey)?.pending).toBe(
      true,
    );
    adoptMuteList(
      localStorageKv,
      muteList([alice.pubkey], 1_001, [change(alice.pubkey, true, 1_000)]),
    );
    expect(readBlockChanges(localStorageKv).get(alice.pubkey)).toEqual({
      blocked: true,
      at: 1_000,
    });
  });

  it("publishes only changes with a time", () => {
    blockPubkey(localStorageKv, alice.pubkey);
    localStorage.setItem(
      BLOCKED_NOSTR_PUBKEYS_STORAGE_KEY,
      JSON.stringify([alice.pubkey, bob.pubkey]),
    );
    expect(toMuteListChanges(readBlockChanges(localStorageKv))).toEqual([
      change(alice.pubkey, true, 1_000),
    ]);
  });
});
