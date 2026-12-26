import {
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Queue,
  Result,
  Stream,
} from "effect";
import type { Cause, Scope } from "effect";
import { NoReadRelaysConfigured } from "../domain/errors";
import type { Pubkey } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import { ProfileWatchRouted } from "../inspector/events";
import type { SignedPlainEvent } from "../internal/nostrEvent";
import { firstTagValue } from "../internal/nostrEvent";
import { decodeUnverifiedPlainEvent } from "../internal/plainEvent";
import { verifyNostrEvent } from "../internal/secp256k1";
import { acquireStreamQueue } from "../internal/streamQueue";
import { nowSeconds } from "../internal/time";
import { watchAuthors } from "../internal/watchAuthors";
import { makeTimeSlicedYield } from "../internal/yield";
import { NostrTransport } from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";
import { WatchCoverageStore } from "../watch/WatchCoverageStore";
import {
  decodeProfileEvent,
  decodeStatusEvent,
  PROFILE_KIND,
  STATUS_D_GENERAL,
  STATUS_KIND,
} from "./codec";
import { ProfileEventDropped } from "./events";
import type { ProfileDropReason, ProfileWatchEvent } from "./events";

export interface ProfileWatchOptions {
  /** Base delay of the per-relay resubscribe backoff. */
  readonly resubscribeDelay?: Duration.Duration;
  /**
   * Optional already-verified `created_at` watermark per `(pubkey, kind)` from
   * persistent cache; events at or before it are dropped as stale before
   * verifying their signature.
   */
  readonly knownUpdatedAt?: (
    pubkey: Pubkey,
    kind: number,
  ) => number | undefined;
}

const DEFAULT_RESUBSCRIBE_DELAY = Duration.seconds(5);

/**
 * Long-lived profile subscription: one kind 0 and one kind 30315 filter per
 * author chunk on every read relay for a fixed pubkey set, authors split at
 * `AUTHOR_FILTER_LIMIT` so no filter exceeds what relays accept. Newest-wins
 * per (pubkey, kind) — in-session only, so a lagging relay can never
 * downgrade what a faster one already delivered; kind 30315 tracks the
 * `d=general` slot only. `watch` is a scoped resource; watching a different
 * set means closing the scope and calling it again (the react boundary does
 * exactly that).
 */
export class ProfileWatch extends Context.Service<ProfileWatch>()(
  "linkstr/ProfileWatch",
  {
    make: Effect.gen(function* () {
      const transport = yield* NostrTransport;
      const relayPolicy = yield* RelayPolicy;
      const coverageStore = yield* WatchCoverageStore.orInMemory;
      const inspector = yield* Inspector.orNoop;

      const watch = (
        pubkeys: ReadonlyArray<Pubkey>,
        options?: ProfileWatchOptions,
      ): Effect.Effect<
        Stream.Stream<ProfileWatchEvent>,
        NoReadRelaysConfigured,
        Scope.Scope
      > =>
        Effect.gen(function* () {
          const relays = relayPolicy.readRelays;
          if (relays.length === 0) return yield* new NoReadRelaysConfigured();
          if (pubkeys.length === 0) return Stream.empty;
          const resubscribeDelay =
            options?.resubscribeDelay ?? DEFAULT_RESUBSCRIBE_DELAY;

          const watched = new Set<Pubkey>(pubkeys);
          const steps = yield* acquireStreamQueue(
            Queue.unbounded<
              Effect.Effect<Option.Option<ProfileWatchEvent>>,
              Cause.Done
            >(),
          );

          const newestSeen = new Map<string, number>();
          const yieldWhenBusy = makeTimeSlicedYield();
          const isStale = (event: SignedPlainEvent): boolean => {
            const seen = newestSeen.get(`${event.pubkey}:${event.kind}`);
            const cached = options?.knownUpdatedAt?.(event.pubkey, event.kind);
            const best =
              seen !== undefined && cached !== undefined
                ? Math.max(seen, cached)
                : (seen ?? cached);
            return best !== undefined && event.created_at <= best;
          };

          const preFilterReason = (
            event: SignedPlainEvent,
          ): ProfileDropReason | null => {
            if (!watched.has(event.pubkey)) return "unwatched-author";
            switch (event.kind) {
              case PROFILE_KIND:
                return isStale(event) ? "stale" : null;
              case STATUS_KIND:
                if (firstTagValue(event.tags, "d") !== STATUS_D_GENERAL)
                  return "other-d-tag";
                return isStale(event) ? "stale" : null;
              default:
                return "unsupported-kind";
            }
          };

          const emitDrop = (
            eventId: SignedPlainEvent["id"] | null,
            kind: number | null,
            reason: ProfileDropReason,
          ): Option.Option<ProfileWatchEvent> => {
            inspector.emit(
              () =>
                new ProfileWatchRouted(
                  {
                    eventId,
                    kind,
                    event: new ProfileEventDropped({ eventId, reason }),
                  },
                  { disableChecks: true },
                ),
            );
            return Option.none();
          };

          const processRaw = (
            raw: unknown,
          ): Effect.Effect<Option.Option<ProfileWatchEvent>> =>
            Effect.gen(function* () {
              const decoded = decodeUnverifiedPlainEvent(raw);
              if (Result.isFailure(decoded)) {
                return emitDrop(null, null, decoded.failure);
              }
              const event = decoded.success;
              const rejected = preFilterReason(event);
              if (rejected !== null) {
                return emitDrop(event.id, event.kind, rejected);
              }
              const valid = verifyNostrEvent(event);
              yield* yieldWhenBusy;
              if (!valid) {
                return emitDrop(null, null, "invalid-signature");
              }
              const routed: Result.Result<
                ProfileWatchEvent,
                ProfileDropReason
              > =
                event.kind === PROFILE_KIND
                  ? decodeProfileEvent(event)
                  : decodeStatusEvent(event, yield* nowSeconds);
              if (Result.isFailure(routed)) {
                return emitDrop(event.id, event.kind, routed.failure);
              }
              const fact = routed.success;
              newestSeen.set(`${event.pubkey}:${event.kind}`, event.created_at);
              inspector.emit(
                () =>
                  new ProfileWatchRouted(
                    {
                      eventId: event.id,
                      kind: event.kind,
                      event: fact,
                    },
                    { disableChecks: true },
                  ),
              );
              return Option.some(fact);
            });

          for (const kind of [PROFILE_KIND, STATUS_KIND])
            yield* watchAuthors({
              transport,
              coverageStore,
              relays,
              kind,
              authors: [...watched],
              resubscribeDelay,
              cachedUpdatedAt: (author) =>
                options?.knownUpdatedAt?.(author, kind),
              seenUpdatedAt: (author) => newestSeen.get(`${author}:${kind}`),
              onEvent: (event) => {
                Queue.offerUnsafe(steps, processRaw(event));
              },
              afterEvents: (effect) => {
                Queue.offerUnsafe(steps, Effect.as(effect, Option.none()));
              },
            });

          return Stream.fromQueue(steps).pipe(
            Stream.mapEffect((step) => step),
            Stream.filter(Option.isSome),
            Stream.map(({ value }) => value),
          );
        });

      return { watch } as const;
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}
