import {
  ClientId,
  NostrTransport,
  ProfileMetadata,
  SeenReceiptDraft,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { recipientOf } from "@linky-fit/linkstr/testing";
import { Layer } from "effect";
import { AtomRegistry, linkstrCommands, linkstrConfigAtom } from "./index";
import {
  configWith,
  fakeTransport,
  makeIdentity,
  type PublishedEvent,
} from "./testing";

const [alice, bob, carol] = [makeIdentity(), makeIdentity(), makeIdentity()];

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
    await linkstrCommands(registry).fetchOwnMuteList();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(published.filter((e) => e.pubkey === bob.pubkey)).toEqual([]);
    expect(published.map(recipientOf)).not.toContain(bob.pubkey);
  });
});
