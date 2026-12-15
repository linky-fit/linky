import { Effect, Layer } from "effect";
import { finalizeEvent } from "nostr-tools";
import { RelayUrl } from "./domain/primitives";
import {
  RelayUnreachable,
  type NostrTransportService,
} from "./services/NostrTransport";
import { RelayPolicy } from "./services/RelayPolicy";
import { MintRecommendations } from "./mintRecommendations";
import { makeIdentity, stubPlainTransport } from "./testing";

const fetchReviews = (fetch: NostrTransportService["fetch"]) => {
  const readRelay = RelayUrl.make("wss://read.test");
  const policy = RelayPolicy.fixed({
    readRelays: [readRelay, RelayUrl.make("wss://offline.test")],
    writeRelays: [RelayUrl.make("wss://write.test")],
  });
  const transport = stubPlainTransport([], () => true, {
    fetch: (relay, filter) => {
      if (relay === "wss://offline.test") {
        expect(filter.kinds).toEqual([38000]);
        return Effect.fail(new RelayUnreachable({ relay, detail: null }));
      }
      expect(relay).toBe(readRelay);
      return fetch(relay, filter);
    },
  });
  return Effect.runPromise(
    Effect.flatMap(MintRecommendations, (service) => service.fetch()).pipe(
      Effect.provide(
        MintRecommendations.layer.pipe(
          Layer.provide(Layer.merge(transport, policy)),
        ),
      ),
    ),
  );
};

it("reads signed Cashu recommendations once per address, without querying for a particular issuer", async () => {
  const author = makeIdentity();
  const url = "https://mint.example/path";
  const review = (
    d: string,
    created_at: number,
    content: string,
    k = "38172",
  ) =>
    finalizeEvent(
      {
        kind: 38000,
        created_at,
        content,
        tags: [
          ["k", k],
          ["d", d],
          ["u", url],
        ],
      },
      author.secretKey,
    );
  const recent = review("mint", 3, "[4/5] quick");
  const result = await fetchReviews((_, filter) => {
    expect(filter).toEqual({
      kinds: [38000],
      "#k": ["38172"],
      limit: 300,
      until: expect.any(Number),
    });
    return Effect.succeed([
      review("mint", 1, "[1/5]"),
      recent,
      recent,
      review("other", 2, "[9/5]"),
      review("unrelated", 4, "[2/5]", "38173"),
      { ...review("forged", 5, "[2/5]"), content: "[5/5]" },
    ]);
  });
  expect(result).toEqual([
    { author: recent.pubkey, createdAt: 3, urls: [url], rating: 4 },
    { author: recent.pubkey, createdAt: 2, urls: [url], rating: null },
  ]);
});

it("resolves only the referenced signer and current address, without following a relay hint", async () => {
  const author = makeIdentity();
  const issuer = makeIdentity();
  const signed = (
    kind: number,
    created_at: number,
    tags: string[][],
    signer = author,
  ) =>
    finalizeEvent(
      { kind, created_at, tags, content: "[5/5]" },
      signer.secretKey,
    );
  const review = (d: string, target = d) =>
    signed(38000, 10, [
      ["k", "38172"],
      ["d", d],
      ["a", `38172:${issuer.pubkey}:${target}`, "wss://hint.test"],
    ]);
  const announcement = (
    d: string,
    time: number,
    url: string,
    extra: string[][] = [],
    signer = issuer,
  ) => signed(38172, time, [["d", d], ["u", url], ...extra], signer);
  const url = "https://mint.example/current";
  const result = await fetchReviews((_, filter) => {
    if (filter.kinds?.[0] === 38000)
      return Effect.succeed([
        review("mint"),
        review("expired"),
        review("missing"),
        review("wrong", "mint"),
        signed(38000, 1, [
          ["d", "old"],
          ["k", "38172"],
          ["u", url],
        ]),
        signed(38000, 2, [
          ["d", "old"],
          ["k", "38172"],
          ["u", url],
          ["expiration", "3"],
        ]),
      ]);
    expect(filter).toEqual({
      kinds: [38172],
      authors: [issuer.pubkey],
      limit: 300,
      until: expect.any(Number),
    });
    return Effect.succeed([
      announcement("mint", 1, "https://stale.example"),
      announcement("mint", 2, url, [["d", "ignored"]]),
      announcement("mint", 3, "https://other.example", [], author),
      {
        ...announcement("mint", 4, "https://forged.example"),
        content: "tampered",
      },
      announcement("expired", 1, url),
      announcement("expired", 2, url, [["expiration", "3"]]),
    ]);
  });
  expect(result).toEqual([
    { author: author.pubkey, createdAt: 10, urls: [url], rating: 5 },
  ]);
});

it("keeps direct reviews if no relay answers the announcement query", async () => {
  const author = makeIdentity();
  const review = (d: string, tag: string[]) =>
    finalizeEvent(
      {
        kind: 38000,
        created_at: 10,
        content: "[3/5]",
        tags: [["k", "38172"], ["d", d], tag],
      },
      author.secretKey,
    );
  const url = "https://direct.example";
  const indirect = review("other", ["a", `38172:${author.pubkey}:other`]);
  const offline = (includeDirect: boolean) =>
    fetchReviews((relay, filter) =>
      filter.kinds?.[0] === 38000
        ? Effect.succeed(
            includeDirect
              ? [review("direct", ["u", url]), indirect]
              : [indirect],
          )
        : Effect.fail(new RelayUnreachable({ relay, detail: null })),
    );
  expect((await offline(true)).map((r) => r.urls)).toEqual([[url]]);
  await expect(offline(false)).rejects.toMatchObject({
    _tag: "AllRelaysUnreachable",
  });
});
