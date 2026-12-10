import { Effect, Exit, Layer, Option } from "effect";
import { verifyEvent } from "nostr-tools";
import type { Event as NostrToolsEvent } from "nostr-tools";
import { RelayUrl } from "../domain/primitives";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import type { NostrTransport } from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";
import type { SignedPlainEvent } from "../internal/nostrEvent";
import { makeIdentity, stubPlainTransport } from "../testing";
import { decodeProfileMetadata, encodeProfileContent } from "./codec";
import { ProfileMetadata } from "./domain";
import { Profiles } from "./Profiles";

const alice = makeIdentity();

const relayA = RelayUrl.make("wss://relay-a.test");
const relayB = RelayUrl.make("wss://relay-b.test");

const stubTransport = (
  published: Array<SignedPlainEvent>,
  stored: ReadonlyMap<RelayUrl, ReadonlyArray<NostrToolsEvent>> = new Map(),
): Layer.Layer<NostrTransport> =>
  stubPlainTransport(published, () => true, {
    fetch: (relay) => Effect.succeed(stored.get(relay) ?? []),
  });

const runWith = <A, E>(
  transport: Layer.Layer<NostrTransport>,
  program: Effect.Effect<A, E, Profiles>,
  relays: ReadonlyArray<RelayUrl> = [relayA, relayB],
  writeRelays: ReadonlyArray<RelayUrl> = relays,
): Promise<Exit.Exit<A, E>> =>
  Effect.runPromiseExit(
    program.pipe(
      Effect.provide(
        Profiles.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              LinkstrIdentity.fromSecretKey(alice.secretKey),
              RelayPolicy.fixed({ readRelays: relays, writeRelays }),
              transport,
            ),
          ),
        ),
      ),
    ),
  );

describe("decodeProfileMetadata", () => {
  it("keeps unmodeled fields through decode and encode", () => {
    const content = {
      name: "alice",
      website: "https://alice.test",
      bot: false,
      nested: { tags: ["a", 1, null] },
    };
    const decoded = decodeProfileMetadata(JSON.stringify(content));
    assert(Option.isSome(decoded));
    expect(decoded.value.extraFields).toEqual({
      website: "https://alice.test",
      bot: false,
      nested: { tags: ["a", 1, null] },
    });

    const next = new ProfileMetadata({ ...decoded.value, name: "bob" });
    expect(JSON.parse(encodeProfileContent(next))).toEqual({
      ...content,
      name: "bob",
    });
  });
});

describe("Profiles.publishProfile", () => {
  it("publishes a signed kind 0 with wire field names, omitting empties", async () => {
    const published: Array<SignedPlainEvent> = [];
    const exit = await runWith(
      stubTransport(published),
      Effect.flatMap(Profiles, (profiles) =>
        profiles.publishProfile(
          new ProfileMetadata({
            name: "alice",
            displayName: "Alice",
            lud16: "alice@pay.test",
            about: "",
          }),
        ),
      ),
    );

    assert(Exit.isSuccess(exit));
    expect(published).toHaveLength(1);
    const event = published[0];
    if (event === undefined) return;
    expect(event.kind).toBe(0);
    expect(event.pubkey).toBe(alice.pubkey);
    expect(verifyEvent(event)).toBe(true);
    expect(JSON.parse(event.content)).toEqual({
      name: "alice",
      display_name: "Alice",
      lud16: "alice@pay.test",
    });
  });
});
