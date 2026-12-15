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

export const discoverableMint = (
  raw: string,
  allowTest: boolean,
  local: boolean,
) => {
  if (raw.length > 256) return null;
  const mint = issuerUrl(raw);
  if (!mint || isHiddenTestMint(mint, allowTest)) return null;
  const { hostname, protocol } = new URL(mint);
  if (hostname === "localhost" || hostname === "127.0.0.1")
    return local ? mint : null;
  return protocol === "https:" &&
    /\.[a-z][a-z0-9-]+$/i.test(hostname) &&
    !hostname.endsWith(".local")
    ? mint
    : null;
};

export const localMintDiscoveryAtom = Atom.readable((get) => {
  const { config } = get(platformAtom);
  return (
    config.isDev ||
    config.isE2e ||
    config.nostrRelays.allowInsecureLocalhostRelays
  );
});

export const summarizeRatings = (
  newestFirst: readonly MintRecommendation[],
  allowTest: boolean,
  local: boolean,
): MintRating[] => {
  const byMint = new Map<string, Map<Pubkey, MintRecommendation>>();
  for (const review of newestFirst) {
    for (const raw of review.urls) {
      const mint = discoverableMint(raw, allowTest, local);
      if (!mint) continue;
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
    const local = get(localMintDiscoveryAtom);
    const allowTest = get(allowTestMintsAtom);
    return Effect.gen(function* () {
      const recommendations = yield* (yield* MintRecommendations).fetch();
      return summarizeRatings(recommendations, allowTest, local);
    });
  })
  .pipe(Atom.setIdleTTL("2 minutes"));

export interface MintContact {
  readonly pubkey: Pubkey;
  readonly name: string;
  readonly pictureUrl: string | null;
}

export interface MintSignal {
  readonly mint: string;
  readonly contacts: MintContact[];
  readonly rating?: MintRating;
}

export const rankMints = (
  ratings: readonly MintRating[],
  contacts: readonly (MintContact & { readonly mints: readonly string[] })[],
  allowTest: boolean,
  local: boolean,
): MintSignal[] => {
  const rows = new Map<string, MintSignal>();
  for (const rating of ratings)
    rows.set(rating.mint, { mint: rating.mint, rating, contacts: [] });
  const seen = new Set<Pubkey>();
  for (const { pubkey, name, pictureUrl, mints } of contacts) {
    if (seen.has(pubkey)) continue;
    seen.add(pubkey);
    for (const mint of new Set(
      mints.map((raw) => discoverableMint(raw, allowTest, local)),
    )) {
      if (!mint) continue;
      const row: MintSignal = rows.get(mint) ?? { mint, contacts: [] };
      row.contacts.push({ pubkey, name, pictureUrl });
      rows.set(mint, row);
    }
  }
  return [...rows.values()].sort(
    (a, b) =>
      b.contacts.length - a.contacts.length ||
      (b.rating?.average ?? 0) - (a.rating?.average ?? 0) ||
      (b.rating?.count ?? 0) - (a.rating?.count ?? 0) ||
      a.mint.localeCompare(b.mint),
  );
};
