import { Effect, Layer } from "effect";
import { finalizeEvent } from "nostr-tools";
import { RelayUrl } from "./domain/primitives";
import { RelayPolicy } from "./services/RelayPolicy";
import { MintRecommendations } from "./mintRecommendations";
import { makeIdentity, stubPlainTransport } from "./testing";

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
  const readRelay = RelayUrl.make("wss://read.test");
  const policy = RelayPolicy.fixed({
    readRelays: [readRelay],
    writeRelays: [RelayUrl.make("wss://write.test")],
  });
  const transport = stubPlainTransport([], () => true, {
    fetch: (relay, filter) => {
      expect(relay).toBe(readRelay);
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
    },
  });
  const result = await Effect.runPromise(
    Effect.flatMap(MintRecommendations, (service) => service.fetch()).pipe(
      Effect.provide(
        MintRecommendations.layer.pipe(
          Layer.provide(Layer.merge(transport, policy)),
        ),
      ),
    ),
  );
  expect(result).toEqual([
    { author: recent.pubkey, createdAt: 3, urls: [url], rating: 4 },
    { author: recent.pubkey, createdAt: 2, urls: [url], rating: null },
  ]);
});
