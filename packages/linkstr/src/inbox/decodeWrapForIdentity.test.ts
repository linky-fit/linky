import { wrapEvent } from "nostr-tools/nip59";
import { makeIdentity } from "../testing";
import { decodeWrapForIdentity } from "./decodeWrapEvent";

const alice = makeIdentity();
const bob = makeIdentity();

const chatFromBob = () =>
  JSON.parse(
    JSON.stringify(
      wrapEvent(
        {
          pubkey: bob.pubkey,
          created_at: 1_754_000_000,
          kind: 14,
          tags: [["p", alice.pubkey]],
          content: "hello",
        },
        bob.secretKey,
        alice.pubkey,
      ),
    ),
  );

describe("decodeWrapForIdentity", () => {
  it("routes a raw wrap as the inbox would, with the recipient's key alone", () => {
    expect(decodeWrapForIdentity(chatFromBob(), alice.secretKey)).toMatchObject(
      {
        _tag: "ChatMessageReceived",
        from: bob.pubkey,
        body: { _tag: "TextBody", text: "hello" },
      },
    );
  });

  it("drops a wrap addressed to another key", () => {
    expect(
      decodeWrapForIdentity(chatFromBob(), makeIdentity().secretKey),
    ).toMatchObject({ _tag: "WrapDropped" });
  });
});
