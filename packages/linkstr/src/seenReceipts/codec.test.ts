import { Result } from "effect";
import { ClientId, UnixSeconds } from "../domain/primitives";
import { decodeWrapEvent } from "../inbox/decodeWrapEvent";
import { wrapRumorFor } from "../internal/giftWrap";
import { Rumor } from "../internal/nostrEvent";
import type { LinkstrIdentityService } from "../services/LinkstrIdentity";
import { makeIdentity } from "../testing";
import { decodeSeenReceiptRumor, encodeSeenReceiptRumor } from "./codec";
import { SeenReceiptDraft } from "./domain";

const decodeWrap = (input: unknown, identity: LinkstrIdentityService) =>
  decodeWrapEvent(input, identity).event;

const alice = makeIdentity();
const bob = makeIdentity();

const clientId = ClientId.make("client-1");
const sentAt = UnixSeconds.make(1_754_000_000);
const sinceSec = UnixSeconds.make(1_753_000_000);
const seenUpToSec = UnixSeconds.make(1_753_999_000);

const draft = new SeenReceiptDraft({ to: bob.pubkey, sinceSec, seenUpToSec });

// Every wrap crosses a JSON boundary so tests exercise the wire shape, not
// class instances.
const overWire = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

describe("seen receipt roundtrip", () => {
  it("recipient copy decodes to SeenReceiptReceived", () => {
    const rumor = encodeSeenReceiptRumor(draft, alice.pubkey, sentAt, clientId);
    const wrap = wrapRumorFor(rumor, alice.secretKey, bob.pubkey);
    expect(decodeWrap(overWire(wrap), bob)).toEqual(
      expect.objectContaining({
        _tag: "SeenReceiptReceived",
        receiptId: rumor.id,
        from: alice.pubkey,
        sinceSec,
        seenUpToSec,
        sentAt,
      }),
    );
  });
});

describe("decodeSeenReceiptRumor validation", () => {
  const validRumor = encodeSeenReceiptRumor(
    draft,
    alice.pubkey,
    sentAt,
    clientId,
  );

  const rumorWith = (overrides: Partial<typeof validRumor>): Rumor =>
    new Rumor({ ...validRumor, ...overrides });

  it("rejects a receipt without the linky marker tag", () => {
    const rumor = rumorWith({
      tags: validRumor.tags.filter((tag) => tag[0] !== "linky"),
    });
    expect(decodeSeenReceiptRumor(rumor, bob.pubkey)).toEqual(
      Result.fail("invalid-seen-receipt"),
    );
  });

  it("rejects an empty window (since >= seenUpTo)", () => {
    const rumor = rumorWith({ content: String(sinceSec) });
    expect(decodeSeenReceiptRumor(rumor, bob.pubkey)).toEqual(
      Result.fail("invalid-seen-receipt"),
    );
  });

  it("rejects a receipt not addressed to me", () => {
    const mallory = makeIdentity();
    expect(decodeSeenReceiptRumor(validRumor, mallory.pubkey)).toEqual(
      Result.fail("not-addressed-to-me"),
    );
  });
});
