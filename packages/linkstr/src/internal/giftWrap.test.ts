import { Result, Schema } from "effect";
import { getConversationKey } from "nostr-tools/nip44";
import { wrapEvent } from "nostr-tools/nip59";
import { makeIdentity } from "../testing";
import { SignedWrapEvent } from "./nostrEvent";
import { makeSealKeys, unwrapToRumor } from "./giftWrap";

vi.mock("nostr-tools/nip44", async (importOriginal) => {
  const nip44 = await importOriginal<typeof import("nostr-tools/nip44")>();
  return { ...nip44, getConversationKey: vi.fn(nip44.getConversationKey) };
});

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

  it("rejects tampered outer tags before decrypting", () => {
    const wrap = makeWrap(Math.floor(Date.now() / 1000));
    const forged = new SignedWrapEvent({
      ...wrap,
      tags: [...wrap.tags, ["p", alice.pubkey]],
    });
    expect(unwrapToRumor(forged, bob.secretKey)).toEqual(
      Result.fail("invalid-wrap"),
    );
  });

  it.each([1, 1_500_000_000])(
    "keeps old history at timestamp %s",
    (timestamp) => {
      expect(
        Result.isSuccess(unwrapToRumor(makeWrap(timestamp), bob.secretKey)),
      ).toBe(true);
    },
  );

  it("allows five minutes of sender clock skew", () => {
    expect(
      Result.isSuccess(
        unwrapToRumor(
          makeWrap(Math.floor(Date.now() / 1000) + 300),
          bob.secretKey,
        ),
      ),
    ).toBe(true);
  });

  it.each([Math.floor(Date.now() / 1000) + 3600, Number.MAX_SAFE_INTEGER])(
    "rejects unbounded rumor timestamp %s",
    (timestamp) => {
      expect(unwrapToRumor(makeWrap(timestamp), bob.secretKey)).toEqual(
        Result.fail("invalid-rumor-timestamp"),
      );
    },
  );

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    "rejects malformed timestamp %s",
    (timestamp) => {
      expect(unwrapToRumor(makeWrap(timestamp), bob.secretKey)).toEqual(
        Result.fail("malformed-rumor"),
      );
    },
  );

  it("derives a sender's seal key once per recipient through makeSealKeys", () => {
    const sender = makeIdentity();
    const recipients = [makeIdentity(), makeIdentity()];
    const wrapFor = (recipient: ReturnType<typeof makeIdentity>, i: number) =>
      Schema.decodeUnknownSync(SignedWrapEvent)(
        wrapEvent(
          {
            pubkey: sender.pubkey,
            created_at: 1_700_000_000 + i,
            kind: 14,
            tags: [["p", recipient.pubkey]],
            content: `message ${i}`,
          },
          sender.secretKey,
          recipient.pubkey,
        ),
      );
    const wraps = recipients.flatMap((recipient) => {
      const sealKeys = makeSealKeys(recipient.secretKey);
      return [0, 1, 2].map((i) => ({
        recipient,
        sealKeys,
        wrap: wrapFor(recipient, i),
      }));
    });
    vi.mocked(getConversationKey).mockClear();

    const contents = wraps.map(({ recipient, sealKeys, wrap }) =>
      Result.map(
        unwrapToRumor(wrap, recipient.secretKey, sealKeys.keyOf),
        (rumor) => rumor.content,
      ),
    );

    expect(contents).toEqual(
      [0, 1, 2, 0, 1, 2].map((i) => Result.succeed(`message ${i}`)),
    );
    // One per wrap for its one-time key, one per recipient for the sender.
    expect(getConversationKey).toHaveBeenCalledTimes(6 + 2);
  });
});
