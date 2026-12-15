import {
  MintRecommendations,
  type MintRecommendation,
  type Pubkey,
} from "@linky-fit/linkstr";
import { Atom, linkstrRuntimeAtom } from "@linky-fit/linkstr-react";
import { Effect } from "effect";
import { isHiddenTestMint } from "../../utils/mint";
import { platformAtom } from "../platform";
import { allowTestMintsAtom } from "../session/settings";
import { issuerUrl } from "./mintTrust";

export interface MintRating {
  readonly mint: string;
  readonly average: number;
  readonly count: number;
  readonly latest: number;
  readonly fiveStars: number;
  readonly low: number;
}

export const summarizeRatings = (
  newestFirst: readonly MintRecommendation[],
  allowTest: boolean,
  local: boolean,
): MintRating[] => {
  const byMint = new Map<string, Map<Pubkey, MintRecommendation>>();
  for (const review of newestFirst) {
    for (const raw of review.urls) {
      if (raw.length > 256) continue;
      const mint = issuerUrl(raw);
      if (!mint || isHiddenTestMint(mint, allowTest)) continue;
      const { hostname, protocol } = new URL(mint);
      const loopback = hostname === "localhost" || hostname === "127.0.0.1";
      if (
        loopback
          ? !local
          : protocol !== "https:" ||
            !/\.[a-z][a-z0-9-]+$/i.test(hostname) ||
            hostname.endsWith(".local")
      )
        continue;
      const authors = byMint.get(mint) ?? new Map<Pubkey, MintRecommendation>();
      if (!authors.has(review.author)) authors.set(review.author, review);
      byMint.set(mint, authors);
    }
  }
  const ratings: MintRating[] = [];
  for (const [mint, authors] of byMint) {
    const reviews = [...authors.values()];
    const scores = reviews.flatMap((r) => r.rating ?? []);
    const latest = reviews.find((r) => r.rating !== null)?.createdAt;
    if (!latest) continue;
    ratings.push({
      mint,
      count: scores.length,
      average: scores.reduce((a, b) => a + b, 0) / scores.length,
      latest,
      fiveStars: scores.filter((n) => n === 5).length,
      low: scores.filter((n) => n <= 2).length,
    });
  }
  return ratings.sort(
    (a, b) => b.count - a.count || a.mint.localeCompare(b.mint),
  );
};

export const mintRatingsAtom = linkstrRuntimeAtom
  .atom((get) => {
    const { config } = get(platformAtom);
    const local =
      config.isDev ||
      config.isE2e ||
      config.nostrRelays.allowInsecureLocalhostRelays;
    const allowTest = get(allowTestMintsAtom);
    return Effect.gen(function* () {
      const recommendations = yield* (yield* MintRecommendations).fetch();
      return summarizeRatings(recommendations, allowTest, local);
    });
  })
  .pipe(Atom.setIdleTTL("2 minutes"));
