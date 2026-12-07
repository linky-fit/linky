import {
  Pubkey,
  RumorId,
  SeenReceiptReceived,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { getPublicKey } from "nostr-tools";
import { describe, expect, it, vi } from "vitest";
import { createSecretKey } from "../testing/nostrKeys";
import {
  applySeenReceiptReceived,
  resolvePeerSeenAdvance,
  type PeerSeenWindow,
  type SeenReceiptInboxContext,
} from "./seenReceiptInbox";

const peerPubkey = getPublicKey(createSecretKey(2));
const RECEIPT_ID = "b".repeat(64);
const NOW_SEC = 1_700_000_100;
const SINCE_SEC = 1_699_000_000;
const SEEN_UP_TO_SEC = 1_700_000_000;

const receiptReceived = (
  overrides: Partial<ConstructorParameters<typeof SeenReceiptReceived>[0]> = {},
): SeenReceiptReceived =>
  new SeenReceiptReceived({
    receiptId: RumorId.make(RECEIPT_ID),
    from: Pubkey.make(peerPubkey),
    sinceSec: UnixSeconds.make(SINCE_SEC),
    seenUpToSec: UnixSeconds.make(SEEN_UP_TO_SEC),
    sentAt: UnixSeconds.make(SEEN_UP_TO_SEC),
    ...overrides,
  });

const createContext = (
  overrides: Partial<SeenReceiptInboxContext> = {},
): SeenReceiptInboxContext => ({
  advanceContactPeerSeen: vi.fn(),
  findContactId: () => "contact-1",
  getPeerSeenWindow: () => null,
  identitySinceSec: null,
  isBlockedPubkey: () => false,
  nowSec: NOW_SEC,
  recordSentSeenReceipt: vi.fn(),
  ...overrides,
});

describe("resolvePeerSeenAdvance", () => {
  it("advances only when seenUpToSec strictly increases", () => {
    const incoming: PeerSeenWindow = {
      sinceSec: SINCE_SEC,
      seenUpToSec: SEEN_UP_TO_SEC,
    };
    const current = { sinceSec: SINCE_SEC, seenUpToSec: SEEN_UP_TO_SEC };
    expect(resolvePeerSeenAdvance(current, incoming, NOW_SEC)).toBeNull();
    expect(
      resolvePeerSeenAdvance(
        current,
        { ...incoming, seenUpToSec: SEEN_UP_TO_SEC + 1 },
        NOW_SEC,
      ),
    ).toEqual({ sinceSec: SINCE_SEC, seenUpToSec: SEEN_UP_TO_SEC + 1 });
  });
});

describe("applySeenReceiptReceived", () => {
  it("advances the contact's window", () => {
    const advanceContactPeerSeen = vi.fn();
    applySeenReceiptReceived(
      receiptReceived(),
      createContext({ advanceContactPeerSeen }),
    );
    expect(advanceContactPeerSeen).toHaveBeenCalledWith("contact-1", {
      sinceSec: SINCE_SEC,
      seenUpToSec: SEEN_UP_TO_SEC,
    });
  });

  it("drops receipts from blocked pubkeys", () => {
    const advanceContactPeerSeen = vi.fn();
    applySeenReceiptReceived(
      receiptReceived(),
      createContext({ advanceContactPeerSeen, isBlockedPubkey: () => true }),
    );
    expect(advanceContactPeerSeen).not.toHaveBeenCalled();
  });

  it("drops receipts from unknown contacts", () => {
    const advanceContactPeerSeen = vi.fn();
    applySeenReceiptReceived(
      receiptReceived(),
      createContext({ advanceContactPeerSeen, findContactId: () => null }),
    );
    expect(advanceContactPeerSeen).not.toHaveBeenCalled();
  });

  it("drops receipts sent before the identity cutoff", () => {
    const advanceContactPeerSeen = vi.fn();
    applySeenReceiptReceived(
      receiptReceived(),
      createContext({
        advanceContactPeerSeen,
        identitySinceSec: SEEN_UP_TO_SEC + 1,
      }),
    );
    expect(advanceContactPeerSeen).not.toHaveBeenCalled();
  });
});
