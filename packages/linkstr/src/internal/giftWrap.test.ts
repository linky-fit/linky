import { Result, Schema } from "effect";
import { wrapEvent } from "nostr-tools/nip59";
import { makeIdentity } from "../testing";
import { SignedWrapEvent } from "./nostrEvent";
import { unwrapToRumor } from "./giftWrap";

const alice = makeIdentity();
const bob = makeIdentity();
const makeWrap = (createdAt: number) => {
  const fields = {
    pubkey: alice.pubkey,
    created_at: createdAt,
    kind: 14,
    tags: [["p", bob.pubkey]],
    content: "hello",
  };
  return Schema.decodeUnknownSync(SignedWrapEvent)(
    wrapEvent(fields, alice.secretKey, bob.pubkey),
  );
};

describe("authenticated wrap boundaries", () => {
  it("rejects a forged outer signature even when its ciphertext decrypts", () => {
    const wrap = makeWrap(Math.floor(Date.now() / 1000));
    const forged = new SignedWrapEvent({ ...wrap, sig: "00".repeat(64) });
    expect(unwrapToRumor(forged, bob.secretKey)).toEqual(
      Result.fail("invalid-wrap"),
    );
    expect(Result.isSuccess(unwrapToRumor(wrap, bob.secretKey))).toBe(true);
  });

  it("accepts old history and a skewed sender clock, but no other rumor timestamp", () => {
    const now = Math.floor(Date.now() / 1000);
    const unwrap = (createdAt: number) =>
      unwrapToRumor(makeWrap(createdAt), bob.secretKey);
    expect(Result.isSuccess(unwrap(1))).toBe(true);
    expect(Result.isSuccess(unwrap(now + 300))).toBe(true);
    expect(unwrap(now + 3600)).toEqual(Result.fail("invalid-rumor-timestamp"));
    expect(unwrap(1.5)).toEqual(Result.fail("malformed-rumor"));
  });
});
