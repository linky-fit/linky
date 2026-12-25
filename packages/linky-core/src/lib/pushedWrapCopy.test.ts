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
  it("shows a chat text as it reads, from its sender", () => {
    expect(copyOf("Ahoj 👋")).toEqual({
      body: "Ahoj 👋",
      isCashu: false,
      isPaymentNotice: false,
      senderPubkey: peer.pubkey,
    });
  });

  it("names a token by what it is in the device's language, never by its text", () => {
    expect(copyOf(buildCashuToken())).toMatchObject({
      body: "Někdo vám poslal platbu",
      isCashu: true,
    });
  });
});
