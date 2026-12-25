import { Duration, Effect } from "effect";
import type { Scope } from "effect";
import type { Filter } from "nostr-tools";
import type { Pubkey, RelayUrl } from "../domain/primitives";
import type { NostrTransportService } from "../services/NostrTransport";
import type {
  RelayCoverage,
  WatchCoverageStoreService,
} from "../watch/WatchCoverageStore";
import {
  AUTHOR_FILTER_LIMIT,
  chunkAuthors,
  REQUEST_FILTER_LIMIT,
} from "./authorChunks";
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

    const newest = (author: Pubkey): number =>
      Math.max(cached.get(author) ?? 0, seenUpdatedAt(author) ?? 0);

    const recordReplay = (
      relay: RelayUrl,
      replays: RelayCoverage[],
    ): Effect.Effect<void> =>
      Effect.suspend(() => {
        coverage.set(relay, {
          at: Math.min(...replays.map((entry) => entry.at)),
          fullAt: Math.min(...replays.map((entry) => entry.fullAt)),
          missing: [],
        });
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
      group: ReadonlyArray<Pubkey>,
      onReplayed: (replay: RelayCoverage) => Effect.Effect<void>,
    ): Effect.Effect<never> => {
      let last = coverage.get(relay);
      return resubscribeForever(
        transport,
        Effect.flatMap(nowSeconds, (askedAt) => {
          const previous =
            !last ||
            askedAt < last.at ||
            askedAt - last.fullAt >= FULL_REPLAY_INTERVAL_SECONDS
              ? undefined
              : last;
          const fullAt = previous?.fullAt ?? askedAt;
          const missing = new Set(previous?.missing);
          const known = (author: Pubkey) =>
            !missing.has(author) && newest(author) > 0;
          const filters = !previous
            ? filtersFor(group)
            : [
                ...filtersFor(
                  group.filter(known),
                  previous.at - OVERLAP_SECONDS,
                ),
                ...filtersFor(group.filter((author) => !known(author))),
              ];
          return transport
            .subscribe(relay, filters, onEvent, {
              onReplayed: () =>
                afterEvents(
                  Effect.suspend(() => {
                    last = { at: askedAt, fullAt, missing: [] };
                    return onReplayed(last);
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

    // Splitting cached and missing authors on reconnect can cost one more filter.
    const groupSize = AUTHOR_FILTER_LIMIT * (REQUEST_FILTER_LIMIT - 1);
    for (const relay of relays) {
      const replays = new Map<number, RelayCoverage>();
      const count = Math.ceil(authors.length / groupSize);
      for (let i = 0; i < count; i++) {
        const group = authors.slice(i * groupSize, (i + 1) * groupSize);
        yield* Effect.forkScoped(
          keepSubscribed(relay, group, (replay) => {
            replays.set(i, replay);
            return replays.size === count
              ? recordReplay(relay, [...replays.values()])
              : Effect.void;
          }),
        );
      }
    }
  });
