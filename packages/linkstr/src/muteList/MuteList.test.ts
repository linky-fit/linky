import { Effect, Exit, Layer } from "effect";
import { finalizeEvent, verifyEvent } from "nostr-tools";
import { RelayUrl, UnixSeconds } from "../domain/primitives";
import { tagValues } from "../internal/nostrEvent";
import type { SignedPlainEvent } from "../internal/nostrEvent";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import { type NostrTransport } from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";
import { makeIdentity, stubPlainTransport } from "../testing";
import { MuteList, MuteListChange } from "./MuteList";

const alice = makeIdentity();
const bob = makeIdentity();
const carol = makeIdentity();

const relayA = RelayUrl.make("wss://relay-a.test");

const runWith = <A, E>(
  transport: Layer.Layer<NostrTransport>,
  program: Effect.Effect<A, E, MuteList>,
  readRelays: ReadonlyArray<RelayUrl> = [relayA],
): Promise<Exit.Exit<A, E>> =>
  Effect.runPromiseExit(
    program.pipe(
      Effect.provide(
        MuteList.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              LinkstrIdentity.fromSecretKey(alice.secretKey),
              RelayPolicy.fixed({
                readRelays,
                writeRelays: [relayA],
              }),
              transport,
            ),
          ),
        ),
      ),
    ),
  );

describe("MuteList.publishMuteList", () => {
  it("publishes a signed kind 10000 with p tags and empty content", async () => {
    const published: Array<SignedPlainEvent> = [];
    const exit = await runWith(
      stubPlainTransport(published),
      Effect.flatMap(MuteList, (muteList) =>
        muteList.publishMuteList([bob.pubkey, carol.pubkey]),
      ),
    );

    assert(Exit.isSuccess(exit));
    const event = published[0];
    assert(event !== undefined);
    expect(event.kind).toBe(10000);
    expect(event.content).toBe("");
    expect(verifyEvent(event)).toBe(true);
    expect(tagValues(event.tags, "p")).toEqual([bob.pubkey, carol.pubkey]);
    expect(exit.value.eventId).toBe(event.id);
    expect(exit.value.results).toEqual([
      expect.objectContaining({ relay: relayA, accepted: true }),
    ]);
  });

  it("carries timed changes encrypted, and reads them back", async () => {
    const published: Array<SignedPlainEvent> = [];
    const changes = [
      new MuteListChange({
        pubkey: bob.pubkey,
        muted: true,
        at: UnixSeconds.make(200),
      }),
      new MuteListChange({
        pubkey: carol.pubkey,
        muted: false,
        at: UnixSeconds.make(150),
      }),
    ];
    const transport = stubPlainTransport(published, () => true, {
      fetch: () => Effect.sync(() => [...published]),
    });
    await runWith(
      transport,
      Effect.flatMap(MuteList, (muteList) =>
        muteList.publishMuteList([bob.pubkey], { changes, private: true }),
      ),
    );

    const event = published[0];
    assert(event !== undefined);
    expect(event.tags).toEqual([]);
    expect(event.content).not.toContain(bob.pubkey);
    expect(event.content).not.toContain(carol.pubkey);
    const exit = await runWith(
      transport,
      Effect.flatMap(MuteList, (muteList) => muteList.fetchOwnMuteList()),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value?.pubkeys).toEqual([bob.pubkey]);
    expect(exit.value?.changes).toEqual(changes);
  });
});

describe("MuteList.fetchOwnMuteList", () => {
  it("reads no changes from content it cannot decrypt", async () => {
    const exit = await runWith(
      stubPlainTransport([], () => true, {
        fetch: () =>
          Effect.succeed([
            finalizeEvent(
              {
                kind: 10000,
                tags: [["p", bob.pubkey]],
                content: "another client's private items",
                created_at: 200,
              },
              alice.secretKey,
            ),
          ]),
      }),
      Effect.flatMap(MuteList, (muteList) => muteList.fetchOwnMuteList()),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value?.pubkeys).toEqual([bob.pubkey]);
    expect(exit.value?.changes).toEqual([]);
  });
});
