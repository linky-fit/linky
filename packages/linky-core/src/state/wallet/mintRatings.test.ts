import { makeIdentity } from "@linky-fit/linkstr/testing";
import { UnixSeconds, type MintRecommendation } from "@linky-fit/linkstr";
import { describe, expect, it } from "vitest";
import { summarizeRatings, rankMints } from "./mintRatings";

const keys = {
  a: makeIdentity(),
  b: makeIdentity(),
  c: makeIdentity(),
  d: makeIdentity(),
};
const review = (
  author: keyof typeof keys,
  rating: number | null,
  ...urls: string[]
): MintRecommendation => ({
  author: keys[author].pubkey,
  rating,
  urls,
  createdAt: UnixSeconds.make(1234),
});

describe("community mint ratings", () => {
  it("counts a key once per exact issuer and excludes unscored recommendations", () => {
    const mint = "https://mint.example/a";
    expect(
      summarizeRatings(
        [
          review("a", 5, mint, mint + "/"),
          review("a", 1, mint),
          review("b", 2, mint),
          review("c", null, mint),
          review("d", null, "https://mint.example/b"),
          review("d", 4, "https://mint.example/b"),
        ],
        false,
        false,
      ),
    ).toEqual([
      { mint, count: 2, average: 3.5, latest: 1234, fiveStars: 1, low: 1 },
    ]);
  });
  it("keeps local issuers out of public discovery and respects hidden test mints", () => {
    const local = "http://localhost:3338";
    const reviews = [
      review(
        "a",
        5,
        local,
        "https://127.0.0.1",
        "https://10.0.0.2",
        "http://mint.example",
        "https://spoof@mint.example",
        "https://mint.example?key=x",
        "https://testnut.cashu.space",
      ),
    ];
    expect(summarizeRatings(reviews, false, true)).toEqual([]);
    expect(summarizeRatings(reviews, true, false).map((r) => r.mint)).toEqual([
      "https://testnut.cashu.space",
    ]);
  });
});

it("ranks distinct sharing contacts ahead of stars, keeping issuer paths separate", () => {
  const base = "https://mint.example";
  const a = base + "/a",
    b = base + "/b",
    c = base + "/c";
  const alice = {
    name: "Alice",
    pictureUrl: null,
    pubkey: keys.a.pubkey,
    mints: [a, a + "/", b, c, "http://localhost:3338"],
  };
  const bob = { ...alice, name: "Bob", pubkey: keys.b.pubkey, mints: [a] };
  const ratings = summarizeRatings(
    [review("d", 5, base), review("a", 2, b), review("b", 4, c)],
    false,
    false,
  );
  const ranked = rankMints(ratings, [alice, alice, bob], false, false);
  expect(ranked.map((r) => [r.mint, r.contacts.map((p) => p.name)])).toEqual([
    [a, ["Alice", "Bob"]],
    [c, ["Alice"]],
    [b, ["Alice"]],
    [base, []],
  ]);
});
