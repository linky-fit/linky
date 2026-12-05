import { Result } from "effect";
import { verifyEvent } from "nostr-tools";
import type { Event as NostrToolsEvent } from "nostr-tools";
import { wrapEvent } from "nostr-tools/nip59";
import { makeIdentity } from "../testing";
import { authenticateWrap } from "./authenticateWrap";

vi.mock("nostr-tools", async (importOriginal) => {
  const nostrTools = await importOriginal<typeof import("nostr-tools")>();
  return { ...nostrTools, verifyEvent: vi.fn(nostrTools.verifyEvent) };
});

const alice = makeIdentity();
const bob = makeIdentity();

/** A wrap as the relay delivers it: a fresh object, verified by nothing yet. */
const delivered = (): NostrToolsEvent =>
  JSON.parse(
    JSON.stringify(
      wrapEvent(
        {
          pubkey: alice.pubkey,
          created_at: 1_700_000_000,
          kind: 14,
          tags: [["p", bob.pubkey]],
          content: "hello",
        },
        alice.secretKey,
        bob.pubkey,
      ),
    ),
  );

describe("authenticateWrap", () => {
  it("verifies the wrap and its seal when nothing verified the delivered event", () => {
    const raw = delivered();
    vi.mocked(verifyEvent).mockClear();

    expect(Result.isSuccess(authenticateWrap(raw, bob))).toBe(true);
    expect(verifyEvent).toHaveBeenCalledTimes(2);
  });

  it("verifies only the seal of a delivered event nostr-tools already verified", () => {
    const raw = delivered();
    expect(verifyEvent(raw)).toBe(true);
    vi.mocked(verifyEvent).mockClear();

    expect(Result.isSuccess(authenticateWrap(raw, bob))).toBe(true);
    expect(verifyEvent).toHaveBeenCalledTimes(1);
  });

  it("drops a delivered event whose signature nostr-tools found invalid", () => {
    const raw = { ...delivered(), sig: "00".repeat(64) };
    expect(verifyEvent(raw)).toBe(false);

    expect(authenticateWrap(raw, bob)).toEqual(
      Result.fail(
        expect.objectContaining({ wrapId: raw.id, reason: "invalid-wrap" }),
      ),
    );
  });
});
