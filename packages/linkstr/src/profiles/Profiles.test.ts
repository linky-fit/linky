import { Deferred, Effect, Exit, Layer, Option } from "effect";
import { finalizeEvent, verifyEvent } from "nostr-tools";
import type { Event as NostrToolsEvent } from "nostr-tools";
import { RelayUrl } from "../domain/primitives";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import { NostrTransport, RelayPublishResult } from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";
import type { SignedPlainEvent } from "../internal/nostrEvent";
import { makeIdentity, stubPlainTransport } from "../testing";
import { decodeProfileMetadata, encodeProfileContent } from "./codec";
import { ProfileMetadata, StatusDraft } from "./domain";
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

it("orders two profile and status saves made in one second", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const published: SignedPlainEvent[] = [];
    const exit = await runWith(
      stubTransport(published),
      Effect.gen(function* () {
        const profiles = yield* Profiles;
        for (const name of ["first", "second"]) {
          yield* profiles.publishStatus(new StatusDraft({ content: name }));
          yield* profiles.publishProfile(new ProfileMetadata({ name }));
        }
      }),
    );
    assert(Exit.isSuccess(exit));
    const [status, profile, nextStatus, nextProfile] = published;
    assert(status && profile && nextStatus && nextProfile);
    expect(nextStatus.created_at).toBeGreaterThan(status.created_at);
    expect(nextProfile.created_at).toBeGreaterThan(profile.created_at);
  } finally {
    vi.useRealTimers();
  }
});

it("reports a publish once one relay accepts and still waits for the others", async () => {
  const slowRelay = Effect.runSync(Deferred.make<void>());
  const finished: RelayUrl[] = [];
  const acceptedAt: number[] = [];
  const answers = ([relay]: readonly RelayUrl[], accepted: boolean) =>
    Effect.sync(() => {
      assert(relay);
      finished.push(relay);
      return [new RelayPublishResult({ relay, accepted, detail: null })];
    });
  const exit = await runWith(
    Layer.succeed(NostrTransport, {
      fetch: () => Effect.die("fetch not under test"),
      subscribe: () => Effect.die("subscribe not under test"),
      publish: (relays) =>
        relays[0] === relayB
          ? answers(relays, true)
          : Effect.andThen(Deferred.await(slowRelay), answers(relays, false)),
    }),
    Effect.flatMap(Profiles, (profiles) =>
      profiles.publishProfile(
        new ProfileMetadata({ name: "alice" }),
        (sentAt) => {
          acceptedAt.push(sentAt);
          expect(finished).toEqual([relayB]);
          Effect.runSync(Deferred.succeed(slowRelay, undefined));
        },
      ),
    ),
  );
  assert(Exit.isSuccess(exit));
  expect(acceptedAt).toEqual([exit.value.sentAt]);
  expect(exit.value.results.map(({ relay }) => relay)).toEqual([
    relayA,
    relayB,
  ]);
});

it("does not report a publish that every relay refused", async () => {
  const onAccepted = vi.fn();
  const exit = await runWith(
    stubPlainTransport([], () => false),
    Effect.flatMap(Profiles, (profiles) =>
      profiles.publishProfile(
        new ProfileMetadata({ name: "alice" }),
        onAccepted,
      ),
    ),
  );
  expect(Exit.isFailure(exit)).toBe(true);
  expect(onAccepted).not.toHaveBeenCalled();
});

it("withdraws only our profile and listings, superseding even old extra chunks when a relay rejects deletion", async () => {
  const prior = Math.floor(Date.now() / 1000) + 10;
  const signed = (kind: number, d: string, signer = alice) =>
    finalizeEvent(
      { kind, tags: [["d", d]], content: "prior", created_at: prior },
      signer.secretKey,
    );
  const chunk = signed(34133, "listings:2");
  const published: SignedPlainEvent[] = [];
  const exit = await runWith(
    stubPlainTransport(published, (event) => event.kind !== 5, {
      fetch: () =>
        Effect.succeed([
          chunk,
          signed(34133, "other"),
          signed(34133, "listings:1", makeIdentity()),
        ]),
    }),
    Effect.flatMap(Profiles, (profiles) =>
      profiles.withdrawProfileAndListings(),
    ),
  );
  assert(Exit.isSuccess(exit));
  const request = published.find((event) => event.kind === 5);
  assert(request);
  expect(request.tags.filter(([tag]) => tag === "e")).toEqual([
    ["e", chunk.id],
  ]);
  expect(request.tags).toEqual(
    expect.arrayContaining([
      ["a", `0:${alice.pubkey}:`],
      ["a", `34133:${alice.pubkey}:listings`],
      ["a", `34133:${alice.pubkey}:listings:2`],
    ]),
  );
  expect(request.created_at).toBeGreaterThanOrEqual(prior);
  expect(published).toHaveLength(4);
  for (const event of published) {
    expect(verifyEvent(event)).toBe(true);
    expect(event.pubkey).toBe(alice.pubkey);
    if (event.kind !== 5)
      expect(event.created_at).toBeGreaterThan(request.created_at);
  }
  expect(
    published
      .filter((event) => event.kind === 34133)
      .map((event) => event.tags[0]),
  ).toEqual([
    ["d", "listings"],
    ["d", "listings:2"],
  ]);
});
