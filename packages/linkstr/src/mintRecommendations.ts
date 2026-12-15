import { Context, Effect, Layer } from "effect";
import { NoReadRelaysConfigured } from "./domain/errors";
import type { EventId, Pubkey, UnixSeconds } from "./domain/primitives";
import { Inspector } from "./inspector/Inspector";
import { AUTHOR_FILTER_LIMIT } from "./internal/authorChunks";
import { inspectPlainOperation } from "./internal/inspectPlainOperation";
import {
  firstTagValue,
  singleTagValue,
  tagValues,
  type SignedPlainEvent,
} from "./internal/nostrEvent";
import {
  fetchPlainEvents,
  fetchRawEvents,
  toPlainEvents,
} from "./internal/plainFetch";
import { nowSeconds } from "./internal/time";
import { RelayPolicy } from "./services/RelayPolicy";
import { NostrTransport } from "./services/NostrTransport";

export interface MintRecommendation {
  readonly author: Pubkey;
  readonly createdAt: UnixSeconds;
  readonly urls: readonly string[];
  /** A leading [1/5] through [5/5] in the review, or null for a recommendation without stars. */
  readonly rating: number | null;
}

const latestByAddress = (
  events: SignedPlainEvent[],
  kind: number,
  now: UnixSeconds,
) => {
  const latest = new Map<string, SignedPlainEvent>();
  for (const event of events.sort(
    (a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id),
  )) {
    if (event.kind !== kind || event.created_at > now) continue;
    const d = firstTagValue(event.tags, "d");
    if (d === null) continue;
    const address = `${kind}:${event.pubkey}:${d}`;
    if (!latest.has(address)) latest.set(address, event);
  }
  // An expired replacement must not bring an older version back from another relay.
  for (const [address, event] of latest) {
    const expiry = firstTagValue(event.tags, "expiration");
    if (expiry !== null && Number(expiry) <= now) latest.delete(address);
  }
  return latest;
};

const mintUrls = (event: SignedPlainEvent) =>
  tagValues(event.tags, "u").filter(Boolean).slice(0, 10);

const announcementReference = (review: SignedPlainEvent) => {
  const address = singleTagValue(review.tags, "a");
  const d = firstTagValue(review.tags, "d");
  if (!address || !d) return null;
  const match = /^38172:([0-9a-f]{64}):(.+)$/s.exec(address);
  return match?.[1] && match[2] === d ? { address, author: match[1] } : null;
};

export class MintRecommendations extends Context.Service<MintRecommendations>()(
  "linkstr/MintRecommendations",
  {
    make: Effect.gen(function* () {
      const transport = yield* NostrTransport;
      const inspector = yield* Inspector.orNoop;
      const { readRelays: relays } = yield* RelayPolicy;
      const fetch = () =>
        Effect.gen(function* () {
          if (!relays.length) return yield* new NoReadRelaysConfigured();
          const now = yield* nowSeconds;
          const { events, failures } = yield* fetchRawEvents(
            transport,
            relays,
            {
              kinds: [38000],
              "#k": ["38172"],
              limit: 300,
              until: now,
            },
            { perRelayTimeout: "6 seconds" },
          );
          const reviews = [
            ...latestByAddress(toPlainEvents(events), 38000, now).values(),
          ]
            .filter((event) => firstTagValue(event.tags, "k") === "38172")
            .map((event) => {
              const urls = mintUrls(event);
              return {
                event,
                urls,
                reference: urls.length ? null : announcementReference(event),
              };
            });
          // A d tag can itself be a mint URL. Only send the public announcement authors.
          const authors = [
            ...new Set(
              reviews.flatMap(({ reference }) => reference?.author ?? []),
            ),
          ].slice(0, AUTHOR_FILTER_LIMIT);
          let announcements: Map<string, SignedPlainEvent> | undefined;
          if (authors.length) {
            const answered = relays.filter(
              (relay) => !failures.some((failure) => failure.relay === relay),
            );
            const replies = yield* fetchPlainEvents(
              transport,
              answered,
              { kinds: [38172], authors, limit: 300, until: now },
              { perRelayTimeout: "6 seconds" },
            ).pipe(
              Effect.catch((error) =>
                reviews.some(({ urls }) => urls.length)
                  ? Effect.succeed([])
                  : Effect.fail(error),
              ),
            );
            announcements = latestByAddress(replies, 38172, now);
          }
          const result: MintRecommendation[] = [];
          const eventIds = new Set<EventId>();
          for (const { event, urls: direct, reference } of reviews) {
            const announcement = reference
              ? announcements?.get(reference.address)
              : undefined;
            const urls = announcement ? mintUrls(announcement) : direct;
            if (!urls.length) continue;
            if (announcement) eventIds.add(announcement.id);
            const score = /^\s*\[([1-5])\s*\/\s*5\]/.exec(event.content);
            result.push({
              author: event.pubkey,
              createdAt: event.created_at,
              urls,
              rating: score ? Number(score[1]) : null,
            });
            eventIds.add(event.id);
          }
          return { result, eventIds: [...eventIds] };
        }).pipe(
          inspectPlainOperation(inspector, "mintRecommendations.fetch", {
            relays,
          }),
        );
      return { fetch };
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}
