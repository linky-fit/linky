import { decodeWrapForIdentity } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { wrapEvent } from "nostr-tools/nip59";
import { describe, expect, it } from "vitest";
import { buildCashuToken } from "../testing/cashuToken";
import { pushedWrapCopy } from "./pushedWrapCopy";

const me = makeIdentity();
const peer = makeIdentity();

const chatFromPeer = (content: string) =>
  decodeWrapForIdentity(
    JSON.parse(
      JSON.stringify(
        wrapEvent(
          {
            pubkey: peer.pubkey,
            created_at: 1_754_000_000,
            kind: 14,
            tags: [["p", me.pubkey]],
            content,
          },
          peer.secretKey,
          me.pubkey,
        ),
      ),
    ),
    me.secretKey,
  );

const copyOf = (content: string) =>
  pushedWrapCopy(chatFromPeer(content), {
    language: "cs",
    operatorPubkey: null,
  });

describe("pushedWrapCopy", () => {
  it("shows a chat text as it reads, cut at 140 characters, from its sender", () => {
    expect(copyOf("Ahoj 👋")).toEqual({
      body: "Ahoj 👋",
      isCashu: false,
      isPaymentNotice: false,
      senderPubkey: peer.pubkey,
    });
    expect(copyOf("a".repeat(200))?.body).toBe(`${"a".repeat(140)}…`);
  });

  it("names a token by what it is in the device's language, never by its text", () => {
    expect(copyOf(buildCashuToken())).toMatchObject({
      body: "Někdo vám poslal platbu",
      isCashu: true,
    });
  });

  it("has no copy for a wrap it could not read", () => {
    const dropped = decodeWrapForIdentity({}, me.secretKey);
    expect(
      pushedWrapCopy(dropped, { language: "en", operatorPubkey: null }),
    ).toBeNull();
  });
});
