import {
  ClientId,
  NostrTransport,
  ProfileMetadata,
  SeenReceiptDraft,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { recipientOf } from "@linky-fit/linkstr/testing";
import { Layer } from "effect";
import { linkstrCommands } from "./commands";
import { linkstrConfigAtom } from "./config";
import { AtomRegistry } from "./index";
import { configWith, fakeTransport, makeIdentity } from "./testing";
import type { PublishedEvent } from "./testing";

const alice = makeIdentity();
const bob = makeIdentity();
const carol = makeIdentity();

/** Lets a rebuilt runtime run anything it would re-run on its own; callers assert that nothing happened, so this cannot poll. */
const settleRebuild = async (registry: AtomRegistry.AtomRegistry) => {
  await linkstrCommands(registry).fetchOwnMuteList();
  await new Promise((resolve) => setTimeout(resolve, 50));
};

describe("linkstrCommands", () => {
  it("sends nothing under a new key after an identity switch", async () => {
    const registry = AtomRegistry.make();
    const published: Array<PublishedEvent> = [];
    const transport = Layer.succeed(
      NostrTransport,
      fakeTransport(published, []),
    );
    registry.set(linkstrConfigAtom, configWith(alice, transport));
    const commands = linkstrCommands(registry);

    await commands.publishProfile(new ProfileMetadata({ name: "alice" }));
    await commands.publishMuteList([carol.pubkey]);
    await commands.sendSeenReceipt(
      new SeenReceiptDraft({
        to: carol.pubkey,
        sinceSec: UnixSeconds.make(1_754_000_000),
        seenUpToSec: UnixSeconds.make(1_754_000_060),
        clientId: ClientId.make("client-seen"),
      }),
    );
    expect(published.map(recipientOf)).toContain(alice.pubkey);

    registry.set(linkstrConfigAtom, configWith(bob, transport));
    await settleRebuild(registry);

    expect(published.filter((event) => event.pubkey === bob.pubkey)).toEqual(
      [],
    );
    expect(published.map(recipientOf)).not.toContain(bob.pubkey);
  });
});
