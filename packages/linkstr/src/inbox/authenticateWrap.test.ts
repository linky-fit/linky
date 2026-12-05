import { Result } from "effect";
import { verifiedSymbol, verifyEvent } from "nostr-tools";
import type { Event as NostrToolsEvent } from "nostr-tools";
import { wrapEvent } from "nostr-tools/nip59";
import { makeIdentity } from "../testing";
import { authenticateWrap } from "./authenticateWrap";

const alice = makeIdentity();
const bob = makeIdentity();

/** A wrap from alice to bob that nostr-tools verified and marked, as its relay pool does on delivery. */
const verifiedWrap = (content: string): NostrToolsEvent => {
  const wrap: NostrToolsEvent = JSON.parse(
    JSON.stringify(
      wrapEvent(
        {
          pubkey: alice.pubkey,
          created_at: 1_700_000_000,
          kind: 14,
          tags: [["p", bob.pubkey]],
          content,
        },
        alice.secretKey,
        bob.pubkey,
      ),
    ),
  );
  expect(verifyEvent(wrap)).toBe(true);
  expect(wrap[verifiedSymbol]).toBe(true);
  return wrap;
};

describe("authenticateWrap", () => {
  it("rejects a verified wrap whose signed fields changed afterwards, mark and all", () => {
    const changed = verifiedWrap("hello");
    changed.content = verifiedWrap("other").content;
    const copied = { ...verifiedWrap("hello"), created_at: 1_700_000_001 };
    expect(copied[verifiedSymbol]).toBe(true);

    for (const tampered of [changed, copied])
      expect(authenticateWrap(tampered, bob)).toEqual(
        Result.fail(
          expect.objectContaining({
            wrapId: tampered.id,
            reason: "invalid-wrap",
          }),
        ),
      );
  });
});
