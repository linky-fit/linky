import { expect, it } from "vitest";
import { Effect } from "effect";
import * as ls from "@linky-fit/linkstr";
import * as lt from "@linky-fit/linkstr/testing";

it("shares schema classes between the package root and testing subpath", async () => {
  const [sender, peer] = [lt.makeIdentity(), lt.makeIdentity()];
  const published: Array<lt.SignedWrapEvent> = [];
  const receipt = await ls.runLinkstr(
    {
      secretKey: sender.secretKey,
      readRelays: [],
      writeRelays: [ls.RelayUrl.make("wss://relay.example.com")],
      transport: lt.stubWrapTransport(published),
    },
    Effect.gen(function* () {
      return yield* (yield* ls.Reactions).react(
        new ls.ReactionDraft({
          to: peer.pubkey,
          target: ls.RumorId.make("a".repeat(64)),
          targetKind: "text",
          targetAuthor: peer.pubkey,
          emoji: ls.Emoji.make("👍"),
        }),
      );
    }),
  );
  expect(receipt._tag).toBe("ReactionReceipt");
  expect(published).toHaveLength(2);
  expect(receipt.recipientCopy.accepted).toBe(true);
});
