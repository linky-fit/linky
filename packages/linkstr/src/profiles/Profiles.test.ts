import { Effect, Exit, Layer, Option } from "effect";
import { finalizeEvent, verifyEvent } from "nostr-tools";
import type { Event as NostrToolsEvent } from "nostr-tools";
import { RelayUrl } from "../domain/primitives";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import type { LinkstrIdentityService } from "../services/LinkstrIdentity";
import { RelayUnreachable } from "../services/NostrTransport";
import type { NostrTransport } from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";
import type { SignedPlainEvent } from "../internal/nostrEvent";
import { makeIdentity, stubPlainTransport } from "../testing";
import { decodeProfileMetadata, encodeProfileContent } from "./codec";
import { ProfileMetadata } from "./domain";
import { Profiles } from "./Profiles";

const alice = makeIdentity();
const bob = makeIdentity();

const relayA = RelayUrl.make("wss://relay-a.test");
const relayB = RelayUrl.make("wss://relay-b.test");

const base = 1_754_000_000;

const profileEvent = (
  identity: LinkstrIdentityService,
  content: string,
  createdAt: number,
): NostrToolsEvent =>
  finalizeEvent(
    { kind: 0, tags: [], content, created_at: createdAt },
    identity.secretKey,
  );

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
  it("falls back to the legacy image field when picture is missing", () => {
    const metadata = decodeProfileMetadata(
      JSON.stringify({ image: "https://pic.test/a.png" }),
    );
    assert(Option.isSome(metadata));
    expect(metadata.value.picture).toBe("https://pic.test/a.png");

    const both = decodeProfileMetadata(
      JSON.stringify({ picture: "https://pic.test/p.png", image: "x" }),
    );
    assert(Option.isSome(both));
    expect(both.value.picture).toBe("https://pic.test/p.png");
  });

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

describe("Profiles.fetchProfile", () => {
  it("returns the newest decodable profile, skipping a malformed newer one", async () => {
    const stored = new Map<RelayUrl, ReadonlyArray<NostrToolsEvent>>([
      [
        relayA,
        [profileEvent(bob, JSON.stringify({ name: "bob-old" }), base + 1)],
      ],
      [
        relayB,
        [
          profileEvent(bob, "not json", base + 9),
          profileEvent(bob, JSON.stringify({ name: "bob-old" }), base + 1),
        ],
      ],
    ]);

    const exit = await runWith(
      stubTransport([], stored),
      Effect.flatMap(Profiles, (profiles) => profiles.fetchProfile(bob.pubkey)),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value.profile).toEqual(
      expect.objectContaining({
        _tag: "ProfileUpdated",
        pubkey: bob.pubkey,
        updatedAt: base + 1,
        metadata: expect.objectContaining({ name: "bob-old" }),
      }),
    );
  });
});

describe("Profiles.republishOwnProfile", () => {
  const relayC = RelayUrl.make("wss://relay-c.test");
  const relayD = RelayUrl.make("wss://relay-d.test");

  it("copies the newest own profile, unchanged, to write relays without it", async () => {
    const older = profileEvent(alice, JSON.stringify({ name: "old" }), base);
    const newest = profileEvent(
      alice,
      JSON.stringify({ name: "alice" }),
      base + 10,
    );
    const published: Array<SignedPlainEvent> = [];
    const stored = new Map<RelayUrl, ReadonlyArray<NostrToolsEvent>>([
      // Read-only relay: the only one holding the newest profile.
      [relayA, [newest]],
      [relayB, [older]],
      [relayC, [newest]],
    ]);

    const exit = await runWith(
      stubPlainTransport(published, () => true, {
        fetch: (relay) =>
          relay === relayD
            ? new RelayUnreachable({ relay, detail: "down" })
            : Effect.succeed(stored.get(relay) ?? []),
      }),
      Effect.flatMap(Profiles, (profiles) => profiles.republishOwnProfile()),
      [relayA],
      [relayB, relayC, relayD],
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value.map(({ relay }) => relay)).toEqual([relayB]);
    const [copy] = published;
    assert(copy !== undefined);
    expect(copy.id).toBe(newest.id);
    expect(verifyEvent(copy)).toBe(true);
  });

  it("publishes nothing when no relay holds an own profile", async () => {
    const published: Array<SignedPlainEvent> = [];
    const stored = new Map<RelayUrl, ReadonlyArray<NostrToolsEvent>>([
      [relayA, [profileEvent(bob, JSON.stringify({ name: "bob" }), base)]],
    ]);

    const exit = await runWith(
      stubTransport(published, stored),
      Effect.flatMap(Profiles, (profiles) => profiles.republishOwnProfile()),
    );

    expect(exit).toEqual(Exit.succeed([]));
    expect(published).toHaveLength(0);
  });
});
