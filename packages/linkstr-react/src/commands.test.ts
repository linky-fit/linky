import {
  ClientId,
  MessageText,
  NostrTransport,
  OutboxRef,
  OutboxStore,
  ProfileMetadata,
  SeenReceiptDraft,
  StoredOutboxJob,
  TextMessageDraft,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { recipientOf, stubStorage } from "@linky-fit/linkstr/testing";
import type { StubStorage } from "@linky-fit/linkstr/testing";
import { Exit, Layer, Schema } from "effect";
import { linkstrCommands } from "./commands";
import { linkstrConfigAtom } from "./config";
import { AtomRegistry } from "./index";
import { configWith, fakeTransport, makeIdentity, relayB } from "./testing";
import type { PublishedEvent } from "./testing";

const alice = makeIdentity();
const bob = makeIdentity();
const carol = makeIdentity();

const storageKey = "test.outbox";

const decodeStoredJobs = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(StoredOutboxJob)),
);

const storedJobs = (storage: StubStorage) =>
  decodeStoredJobs(storage.map.get(storageKey) ?? "[]");

const textInput = (ref: string) => ({
  op: {
    _tag: "chat.text" as const,
    draft: new TextMessageDraft({
      to: bob.pubkey,
      content: MessageText.make("hello"),
      clientId: ClientId.make(`client-${ref}`),
    }),
  },
  ref: OutboxRef.make(ref),
});

/** Lets a rebuilt runtime run anything it would re-run on its own; callers assert that nothing happened, so this cannot poll. */
const settleRebuild = async (registry: AtomRegistry.AtomRegistry) => {
  await linkstrCommands(registry).fetchOwnMuteList();
  await new Promise((resolve) => setTimeout(resolve, 50));
};

describe("linkstrCommands", () => {
  it("does not repeat an enqueue or a publish when the config changes", async () => {
    const registry = AtomRegistry.make();
    const storage = stubStorage();
    const published: Array<PublishedEvent> = [];
    const config = configWith(
      alice,
      Layer.succeed(NostrTransport, fakeTransport(published, [])),
      { outboxStore: OutboxStore.fromStringStorage(storage, storageKey) },
    );
    registry.set(linkstrConfigAtom, config);
    const commands = linkstrCommands(registry);

    assert(Exit.isSuccess(await commands.enqueueOutbox(textInput("row-1"))));
    assert(
      Exit.isSuccess(
        await commands.publishProfile(new ProfileMetadata({ name: "alice" })),
      ),
    );
    await expect
      .poll(() => storedJobs(storage).map((job) => job.state._tag))
      .toEqual(["awaiting-ack"]);
    const publishedBefore = published.length;

    registry.set(linkstrConfigAtom, { ...config, inspector: true });
    registry.set(linkstrConfigAtom, { ...config, writeRelays: [relayB] });
    await settleRebuild(registry);

    expect(storedJobs(storage)).toHaveLength(1);
    expect(published).toHaveLength(publishedBefore);
    expect(published.filter((event) => event.kind === 0)).toHaveLength(1);
  });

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

  it("runs calls on the runtime current when they are made, even if the identity switches in the same pass", async () => {
    const registry = AtomRegistry.make();
    const storage = stubStorage();
    const published: Array<PublishedEvent> = [];
    const transport = Layer.succeed(
      NostrTransport,
      fakeTransport(published, []),
    );
    const outboxStore = OutboxStore.fromStringStorage(storage, storageKey);
    registry.set(
      linkstrConfigAtom,
      configWith(alice, transport, { outboxStore }),
    );
    const commands = linkstrCommands(registry);

    const enqueued = commands.enqueueOutbox(textInput("row-1"));
    const profile = commands.publishProfile(
      new ProfileMetadata({ name: "alice" }),
    );
    registry.set(
      linkstrConfigAtom,
      configWith(bob, transport, { outboxStore }),
    );
    const [enqueueExit, profileExit] = await Promise.all([enqueued, profile]);
    await settleRebuild(registry);

    assert(Exit.isSuccess(enqueueExit) && Exit.isSuccess(profileExit));
    expect(storedJobs(storage).map((job) => job.ref)).toEqual(["row-1"]);
    expect(
      published
        .filter((event) => event.kind === 0)
        .map((event) => event.pubkey),
    ).toEqual([alice.pubkey]);
    expect(published.filter((event) => event.pubkey === bob.pubkey)).toEqual(
      [],
    );
  });
});
