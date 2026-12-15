import { Context, Effect, Layer } from "effect";
import { NoReadRelaysConfigured } from "./domain/errors";
import type { EventId, Pubkey, UnixSeconds } from "./domain/primitives";
import { Inspector } from "./inspector/Inspector";
import { inspectPlainOperation } from "./internal/inspectPlainOperation";
import { tagValues } from "./internal/nostrEvent";
import { fetchPlainEvents } from "./internal/plainFetch";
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
          const events = yield* fetchPlainEvents(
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
          const seen = new Set<string>();
          const result: MintRecommendation[] = [];
          const eventIds: EventId[] = [];
          for (const event of events.sort(
            (a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id),
          )) {
            if (event.kind !== 38000 || event.created_at > now) continue;
            if (tagValues(event.tags, "k")[0] !== "38172") continue;
            const identifier = tagValues(event.tags, "d")[0];
            if (identifier === undefined) continue;
            const slot = event.pubkey + ":" + identifier;
            if (seen.has(slot)) continue;
            seen.add(slot);
            const urls = tagValues(event.tags, "u")
              .filter(Boolean)
              .slice(0, 10);
            if (!urls.length) continue;
            const score = /^\s*\[([1-5])\s*\/\s*5\]/.exec(event.content);
            result.push({
              author: event.pubkey,
              createdAt: event.created_at,
              urls,
              rating: score ? Number(score[1]) : null,
            });
            eventIds.push(event.id);
          }
          return { result, eventIds };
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
