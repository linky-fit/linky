import type { ChatReactionChip, LocalNostrReaction } from "../types/appTypes";
import { trimString } from "../utils/validation";

type Reaction = Pick<
  LocalNostrReaction,
  "reactorPubkey" | "emoji" | "createdAtSec"
>;

/** One reaction per person: the latest, or the first of equally late ones. */
export const latestReactionByReactor = <T extends Reaction>(
  reactions: readonly T[],
): ReadonlyMap<string, T> => {
  const latest = new Map<string, T>();
  for (const reaction of reactions) {
    const reactor = trimString(reaction.reactorPubkey);
    if (!reactor) continue;
    const prev = latest.get(reactor);
    if (!prev || reaction.createdAtSec > prev.createdAtSec) {
      latest.set(reactor, reaction);
    }
  }
  return latest;
};

export const aggregateReactions = (
  reactions: readonly Reaction[],
  ownPubkey: string | null,
): ChatReactionChip[] => {
  const own = trimString(ownPubkey);

  const buckets = new Map<
    string,
    {
      count: number;
      reactedByMe: boolean;
    }
  >();

  for (const reaction of latestReactionByReactor(reactions).values()) {
    const emoji = trimString(reaction.emoji);
    const reactor = trimString(reaction.reactorPubkey);
    if (!emoji || !reactor) continue;

    const bucket = buckets.get(emoji) ?? {
      count: 0,
      reactedByMe: false,
    };
    bucket.count += 1;
    if (own && reactor === own) bucket.reactedByMe = true;
    buckets.set(emoji, bucket);
  }

  return [...buckets.entries()]
    .map(([emoji, value]) => ({
      emoji,
      count: value.count,
      reactedByMe: value.reactedByMe,
    }))
    .sort((a, b) => b.count - a.count || a.emoji.localeCompare(b.emoji));
};
