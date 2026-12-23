import { makeIdentity } from "@linky-fit/linkstr/testing";
import { UnixSeconds, type MintRecommendation } from "@linky-fit/linkstr";
import { describe, expect, it } from "vitest";
import { summarizeRatings } from "./mintRatings";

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
