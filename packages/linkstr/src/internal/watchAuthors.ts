import { Duration, Effect, Struct } from "effect";
import type { Scope } from "effect";
import type { Filter } from "nostr-tools";
import type { Pubkey, RelayUrl } from "../domain/primitives";
import type { NostrTransportService } from "../services/NostrTransport";
import type {
  RelayCoverage,
  WatchCoverageStoreService,
} from "../watch/WatchCoverageStore";
import { chunkAuthors, subscriptionRequests } from "./authorChunks";
import { resubscribeForever } from "./resubscribe";
import { nowSeconds } from "./time";

const DAY_SECONDS = 24 * 60 * 60;
/** An event may reach a relay this long after its `created_at` and still be asked for. */
const OVERLAP_SECONDS = DAY_SECONDS;
/** Asking for whole histories this often finds the events that arrived later still or carry an older date. */
const FULL_REPLAY_INTERVAL_SECONDS = DAY_SECONDS;

interface AuthorWatch {
  readonly transport: NostrTransportService;
  readonly coverageStore: WatchCoverageStoreService;
  readonly relays: ReadonlyArray<RelayUrl>;
  readonly kind: number;
  readonly authors: ReadonlyArray<Pubkey>;
  readonly resubscribeDelay: Duration.Duration;
  /** The newest event of an author in the consumer's cache. */
  readonly cachedUpdatedAt: (author: Pubkey) => number | undefined;
  /** The newest event of an author this watch gave the consumer. */
  readonly seenUpdatedAt: (author: Pubkey) => number | undefined;
  readonly onEvent: (event: unknown) => void;
  /** Runs `effect` once the consumer has handled every event before it. */
  readonly afterEvents: (effect: Effect.Effect<void>) => void;
}

/**
 * Keeps every relay subscribed to the events of `kind` by `authors`, one
 * resubscribe loop per REQ. A relay is asked only for events since its last
 * complete replay, less an overlap; whole histories are asked for an author it
 * has not replayed yet or whose newest event the cache does not hold, and of
 * everyone once a day, also while the watch stays open.
 */
export const watchAuthors = ({
  transport,
  coverageStore,
  relays,
  kind,
  authors,
  resubscribeDelay,
  cachedUpdatedAt,
  seenUpdatedAt,
  onEvent,
  afterEvents,
}: AuthorWatch): Effect.Effect<void, never, Scope.Scope> =>
  Effect.gen(function* () {
    const openedAt = yield* nowSeconds;
    const stored = yield* coverageStore.load(kind);
    const cached = new Map(
      authors.map((author) => [author, cachedUpdatedAt(author) ?? 0]),
    );
    const cacheHoldsRecorded = (author: Pubkey): boolean =>
      (cached.get(author) ?? 0) >= (stored?.authors[author] ?? Infinity);

    const coverage = new Map<RelayUrl, RelayCoverage>();
    for (const relay of relays) {
      const last = stored?.relays[relay];
      if (
        last === undefined ||
        last.at > openedAt ||
        openedAt - last.fullAt >= FULL_REPLAY_INTERVAL_SECONDS
      )
        continue;
      const missing = new Set(last.missing);
      coverage.set(relay, {
        ...last,
        missing: authors.filter(
          (author) => missing.has(author) || !cacheHoldsRecorded(author),
        ),
      });
    }

    const filtersFor = (
      asked: ReadonlyArray<Pubkey>,
      since?: number,
    ): Array<Filter> =>
      chunkAuthors(asked).map((chunk) => ({
        kinds: [kind],
        authors: chunk,
        ...(since === undefined ? {} : { since }),
      }));

    const requestsTo = (relay: RelayUrl): Array<Array<Filter>> => {
      const last = coverage.get(relay);
      if (last === undefined) return subscriptionRequests(filtersFor(authors));
      const missing = new Set<string>(last.missing);
      return subscriptionRequests([
        ...filtersFor(
          authors.filter((author) => !missing.has(author)),
          last.at - OVERLAP_SECONDS,
        ),
        ...filtersFor(authors.filter((author) => missing.has(author))),
      ]);
    };

    const recordReplay = (relay: RelayUrl): Effect.Effect<void> =>
      Effect.suspend(() => {
        coverage.set(relay, {
          at: openedAt,
          fullAt: coverage.get(relay)?.fullAt ?? openedAt,
          missing: [],
        });
        const newest = (author: Pubkey): number =>
          Math.max(cached.get(author) ?? 0, seenUpdatedAt(author) ?? 0);
        return coverageStore.save(kind, {
          authors: Object.fromEntries(
            authors
              .map((author) => [author, newest(author)] as const)
              .filter(([, updatedAt]) => updatedAt > 0),
          ),
          relays: Object.fromEntries(coverage),
        });
      }).pipe(Effect.ignoreCause);

    const keepSubscribed = (
      relay: RelayUrl,
      request: ReadonlyArray<Filter>,
      onReplayed: Effect.Effect<void>,
    ): Effect.Effect<never> => {
      const wholeHistories = request.map(Struct.omit(["since"]));
      let filters = request;
      let fullAt = coverage.get(relay)?.fullAt ?? openedAt;
      return resubscribeForever(
        Effect.flatMap(nowSeconds, (askedAt) => {
          if (
            askedAt < fullAt ||
            askedAt - fullAt >= FULL_REPLAY_INTERVAL_SECONDS
          ) {
            filters = wholeHistories;
            fullAt = askedAt;
          }
          return transport
            .subscribe(relay, filters, onEvent, {
              onReplayed: () =>
                afterEvents(
                  Effect.suspend(() => {
                    const since = askedAt - OVERLAP_SECONDS;
                    filters = request.map((filter) => ({ ...filter, since }));
                    return onReplayed;
                  }),
                ),
            })
            .pipe(
              Effect.timeout(
                Duration.seconds(
                  fullAt + FULL_REPLAY_INTERVAL_SECONDS - askedAt,
                ),
              ),
            );
        }),
        resubscribeDelay,
      );
    };

    for (const relay of relays) {
      const requests = requestsTo(relay);
      const unanswered = new Set(requests);
      for (const request of requests) {
        yield* Effect.forkScoped(
          keepSubscribed(
            relay,
            request,
            Effect.suspend(() =>
              unanswered.delete(request) && unanswered.size === 0
                ? recordReplay(relay)
                : Effect.void,
            ),
          ),
        );
      }
    }
  });
