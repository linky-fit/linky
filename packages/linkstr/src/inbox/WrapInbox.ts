import {
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Queue,
  Result,
  Schema,
  Stream,
} from "effect";
import type { Cause, Scope } from "effect";
import type { Filter } from "nostr-tools";
import type { BankOfferInboxEvent } from "../bankOffers/events";
import type { ChatInboxEvent } from "../chat/events";
import { RelayRejection } from "../domain/delivery";
import { AllRelaysUnreachable, NoReadRelaysConfigured } from "../domain/errors";
import { isUnixSeconds, UnixSeconds, WrapId } from "../domain/primitives";
import type { RelayUrl } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import {
  InboxRouted,
  InboxWalkGivenUp,
  InboxWrapDeduped,
} from "../inspector/events";
import { makeSealKeys } from "../internal/giftWrap";
import { inspectPlainOperation } from "../internal/inspectPlainOperation";
import { redactInspectorSecrets } from "../internal/redactInspectorSecrets";
import type { InspectedPlainResult } from "../internal/inspectPlainOperation";
import { resubscribeForever } from "../internal/resubscribe";
import { acquireStreamQueue } from "../internal/streamQueue";
import { nowSeconds } from "../internal/time";
import {
  DEFAULT_SEEN_WRAP_IDS_CAPACITY,
  makeSeenWrapIds,
} from "../internal/seenWrapIds";
import type { PaymentNoticeInboxEvent } from "../paymentNotices/events";
import type { AppMessageInboxEvent } from "../appMessages/events";
import type { ReactionInboxEvent } from "../reactions/events";
import type { SeenReceiptInboxEvent } from "../seenReceipts/events";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import { NostrTransport } from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";
import { decodeWrapEventEffect } from "./decodeWrapEvent";
import { HandledWrapStore } from "./HandledWrapStore";
import { InboxCursorStore } from "./InboxCursorStore";
import { WrapDropped } from "./events";
import type { DropReason, InboxDelivery } from "./events";

export type WrapInboxEvent =
  | AppMessageInboxEvent
  | BankOfferInboxEvent
  | ReactionInboxEvent
  | ChatInboxEvent
  | PaymentNoticeInboxEvent
  | SeenReceiptInboxEvent
  | WrapDropped;

/**
 * Stream element of `WrapInboxFeed`: the routed inbox fact plus the receive
 * phase captured when the wrap first arrived — the first relay to deliver a
 * wrap decides its phase, cross-relay duplicates are dropped either way. The
 * codecs stay delivery-agnostic; only the inbox machine knows the boundary.
 */
export interface DeliveredInboxEvent {
  /** First relay to deliver this wrap to this inbox. */
  readonly relay: RelayUrl;
  /** The gift wrap the event came in; null when the outer event was malformed. */
  readonly wrapId: WrapId | null;
  readonly delivery: InboxDelivery;
  readonly event: WrapInboxEvent;
  /**
   * Confirms that the consumer has handled and stored the event for good.
   * The cursor never passes an unconfirmed event, and a `HandledWrapStore`
   * records the wrap so later opens skip it. Only the first confirmation of
   * an event counts.
   */
  readonly ack: Effect.Effect<void>;
  /**
   * Confirms the event for this open only: the cursor may pass it, but the
   * wrap is not recorded as handled, so every later open within the backfill
   * window delivers it again. For an event whose effect is not stored yet,
   * such as one waiting for another event. Without a `HandledWrapStore` it is
   * `ack`.
   */
  readonly ackForNow: Effect.Effect<void>;
}

export interface WrapInboxOptions {
  /** Backfill start when the `InboxCursorStore` holds no cursor yet. */
  readonly since?: UnixSeconds;
  /** Let live events and native controls run between stored wraps on a busy JS thread. */
  readonly yieldDuringBackfill?: boolean;
  /** Base delay of the per-relay resubscribe backoff. */
  readonly resubscribeDelay?: Duration.Duration;
}

export interface WrapFetchOptions {
  readonly extraRelays?: ReadonlyArray<RelayUrl>;
  /**
   * Bounds the whole fan-out; on timeout the fetch resolves null instead of
   * failing. For callers on an external deadline (push events), since a
   * reachable-but-silent relay can hold the fetch for ~11s otherwise.
   */
  readonly timeout?: Duration.Input;
}

export interface WrapInboxFeed {
  /** Single-consumer: fan out downstream if multiple listeners are needed. */
  readonly events: Stream.Stream<DeliveredInboxEvent>;
  /**
   * Completes once this open has caught up: every read relay finished its
   * backfill walk or was given up, and the consumer confirmed every event
   * delivered so far. It stays complete while the feed is open; a new open
   * has its own.
   */
  readonly caughtUp: Effect.Effect<void>;
}

interface RawArrival {
  readonly relay: RelayUrl;
  readonly delivery: InboxDelivery;
  readonly raw: unknown;
}

const GIFT_WRAP_KIND = 1059;

/** NIP-59 wraps carry timestamps randomized up to two days into the past. */
export const NIP59_BACKDATE_MARGIN_SECONDS = 2 * 24 * 60 * 60;

/** The backfill never reaches further back than this, however old the cursor. */
export const MAX_BACKFILL_AGE_SECONDS = 30 * 24 * 60 * 60;

const BACKFILL_PAGE_LIMIT = 200;

/** A relay whose attempts end this many times in a row before its walk finishes stops holding the cursor. */
const MAX_FAILED_WALK_ATTEMPTS = 3;

const DEFAULT_RESUBSCRIBE_DELAY = Duration.seconds(5);

const decodeWrapIdField = Schema.decodeUnknownResult(
  Schema.Struct({ id: WrapId }),
);

const wrapIdOf = (raw: unknown): WrapId | null =>
  Result.match(decodeWrapIdField(raw), {
    onFailure: () => null,
    onSuccess: ({ id }) => id,
  });

const decodeWrapCreatedAt = Schema.decodeUnknownResult(
  Schema.Struct({ created_at: Schema.Int }),
);

const createdAtOf = (raw: unknown): number | null =>
  Result.match(decodeWrapCreatedAt(raw), {
    onFailure: () => null,
    onSuccess: ({ created_at }) => created_at,
  });

/**
 * Drops that come after the outer signature verified, so their wrap id is
 * authentic, and that no later attempt can pass. Every other drop, a codec
 * one included, is delivered again on later opens.
 */
const FINAL_DROP_REASONS: ReadonlySet<DropReason> = new Set<DropReason>([
  "unwrap-failed",
  "invalid-seal",
  "malformed-rumor",
  "sender-forged",
  "forged-rumor-id",
]);

/**
 * Owns the app's single kind-1059 subscription: one filter per read relay,
 * wraps deduped across relays, authenticated and routed by rumor kind into
 * typed inbox facts. Each relay runs its own resubscribe loop, so one dead
 * relay never stalls the others. Every (re)subscription opens a live
 * subscription, then walks the relay's stored wraps back in pages to the
 * cursor minus the NIP-59 backdate margin, so relay result caps never
 * truncate the backfill. The cursor is loaded from and checkpointed to
 * `InboxCursorStore`, and only moves once no read relay has a walk left to
 * finish (or has failed too often) and the consumer has confirmed every
 * delivered wrap. With a `HandledWrapStore`, a wrap the consumer acked is
 * recorded there and skipped before decrypting on every later arrival.
 */
export class WrapInbox extends Context.Service<WrapInbox>()(
  "linkstr/WrapInbox",
  {
    make: Effect.gen(function* () {
      const identity = yield* LinkstrIdentity;
      // Held only by this inbox, so its derived keys go with it.
      const sealKey =
        "secretKey" in identity ? makeSealKeys(identity.secretKey) : undefined;
      const transport = yield* NostrTransport;
      const { dmRelays, readRelays } = yield* RelayPolicy;
      // Fixed-route senders still address the general read relays.
      const inboxRelays = [
        ...new Map(
          [...readRelays, ...(dmRelays ?? [])].map((url) => [
            new URL(url).href,
            url,
          ]),
        ).values(),
      ];
      const cursorStore = yield* InboxCursorStore;
      const handledWraps = yield* HandledWrapStore.orNone;
      const inspector = yield* Inspector.orNoop;

      const fetchWrapEvent = (
        wrapId: WrapId,
        options?: WrapFetchOptions,
      ): Effect.Effect<
        WrapInboxEvent | null,
        AllRelaysUnreachable | NoReadRelaysConfigured
      > => {
        const fetched = Effect.gen(function* () {
          const relays = Array.from(
            new Set([...inboxRelays, ...(options?.extraRelays ?? [])]),
          );
          if (relays.length === 0) return yield* new NoReadRelaysConfigured();
          const filter = {
            ids: [wrapId],
            kinds: [GIFT_WRAP_KIND],
            "#p": [identity.pubkey],
            limit: 1,
          };
          const failures: RelayRejection[] = [];
          let dropped: WrapDropped | null = null;
          const fetchOne = (relay: RelayUrl) =>
            Effect.gen(function* () {
              const answer = yield* Effect.result(
                transport.fetch(relay, filter),
              );
              if (Result.isFailure(answer)) {
                failures.push(new RelayRejection(answer.failure));
              } else {
                for (const raw of answer.success) {
                  if (wrapIdOf(raw) !== wrapId) continue;
                  const { event } = yield* decodeWrapEventEffect(
                    raw,
                    identity,
                    sealKey,
                  );
                  if (event._tag !== "WrapDropped") return event;
                  dropped ??= event;
                }
              }
              return yield* Effect.fail(null);
            });
          const result = yield* Effect.raceAll(relays.map(fetchOne)).pipe(
            Effect.catch(() =>
              failures.length === relays.length
                ? Effect.fail(new AllRelaysUnreachable({ failures }))
                : Effect.succeed(dropped),
            ),
          );
          return { result, eventIds: result === null ? [] : [wrapId] };
        });
        const bounded =
          options?.timeout === undefined
            ? fetched
            : Effect.timeoutOrElse(fetched, {
                duration: options.timeout,
                orElse: () =>
                  Effect.succeed<InspectedPlainResult<WrapInboxEvent | null>>({
                    result: null,
                    eventIds: [],
                  }),
              });
        return bounded.pipe(
          inspectPlainOperation(inspector, "inbox.fetchWrapEvent", {
            wrapId,
            ...options,
          }),
        );
      };

      const open = (
        options?: WrapInboxOptions,
      ): Effect.Effect<WrapInboxFeed, NoReadRelaysConfigured, Scope.Scope> =>
        Effect.gen(function* () {
          const relays = inboxRelays;
          if (relays.length === 0) return yield* new NoReadRelaysConfigured();
          const resubscribeDelay =
            options?.resubscribeDelay ?? DEFAULT_RESUBSCRIBE_DELAY;

          let cursor: UnixSeconds | null =
            (yield* cursorStore.load) ?? options?.since ?? null;
          // Fixed per open, so a relay walking later still reaches wraps others confirmed meanwhile.
          const since = Math.max(
            (cursor ?? 0) - NIP59_BACKDATE_MARGIN_SECONDS,
            (yield* nowSeconds) - MAX_BACKFILL_AGE_SECONDS,
            0,
          );
          if (isUnixSeconds(since))
            yield* handledWraps.forgetBefore(UnixSeconds.make(since));
          let newestConfirmed = 0;
          let signerUnavailable = false;
          let outstanding = 0;
          // Relays that have not finished a walk since it last started; every
          // read relay starts here, so one that is slow to answer holds too.
          const walking = new Set<RelayUrl>(relays);
          const unresolvedBoundaries = new Map<RelayUrl, number>();
          let closed = false;
          const caughtUp = yield* Deferred.make<void>();
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              closed = true;
            }),
          );
          const rawWraps = yield* acquireStreamQueue(
            Queue.unbounded<RawArrival, Cause.Done>(),
          );
          const seenWrapIds = makeSeenWrapIds(DEFAULT_SEEN_WRAP_IDS_CAPACITY);

          const arrive = (arrival: RawArrival): void => {
            if (Queue.offerUnsafe(rawWraps, arrival)) outstanding++;
          };

          // Relays deliver out of order and walks newest first, so the cursor
          // moves only once no walk runs and every delivered wrap is confirmed.
          const advanceWhenSettled = Effect.suspend(() => {
            if (closed || outstanding > 0 || walking.size > 0)
              return Effect.void;
            Deferred.doneUnsafe(caughtUp, Exit.void);
            if (signerUnavailable) return Effect.void;
            const confirmed = Math.min(
              newestConfirmed,
              ...unresolvedBoundaries.values(),
            );
            if (confirmed <= (cursor ?? 0)) return Effect.void;
            const next = UnixSeconds.make(confirmed);
            cursor = next;
            return cursorStore.save(next);
          });

          const settle = (wrapCreatedAt: number | null): Effect.Effect<void> =>
            Effect.gen(function* () {
              if (wrapCreatedAt !== null) {
                // Clamped: a sender-controlled future timestamp must not push
                // the cursor past real time, or restarts would skip everything
                // published before it.
                newestConfirmed = Math.max(
                  newestConfirmed,
                  Math.min(wrapCreatedAt, yield* nowSeconds),
                );
              }
              outstanding--;
              yield* advanceWhenSettled;
            });

          const recordHandled = (wrapId: WrapId, createdAt: number) =>
            Effect.flatMap(nowSeconds, (now) => {
              const datedAt = Math.min(createdAt, now);
              return isUnixSeconds(datedAt)
                ? handledWraps.record(wrapId, datedAt)
                : Effect.void;
            });

          /**
           * `handled` names the wrap `ack` records as handled; null when the
           * wrap must be delivered again on later opens.
           */
          const confirmations = (
            wrapCreatedAt: number | null,
            handled: {
              readonly wrapId: WrapId;
              readonly createdAt: number;
            } | null,
          ): Pick<DeliveredInboxEvent, "ack" | "ackForNow"> => {
            let confirmed = false;
            const confirm = (forGood: boolean) =>
              Effect.suspend(() => {
                if (confirmed) return Effect.void;
                confirmed = true;
                return Effect.andThen(
                  forGood && handled !== null
                    ? recordHandled(handled.wrapId, handled.createdAt)
                    : Effect.void,
                  settle(wrapCreatedAt),
                );
              });
            return { ack: confirm(true), ackForNow: confirm(false) };
          };

          const wrapFilter = (window: Filter): Filter => ({
            kinds: [GIFT_WRAP_KIND],
            "#p": [identity.pubkey],
            ...window,
          });

          // Inclusive pages retain timestamp ties; a saturated boundary holds the cursor there.
          // A relay may add a wrap published meanwhile to an open page, where its date says
          // nothing about how far the page reaches; `published` holds those the live subscription got.
          const walkBack = (relay: RelayUrl, published: Set<string>) =>
            Effect.gen(function* () {
              walking.add(relay);
              const delivered = new Set<string>();
              let until: number | null = null;
              let limit = BACKFILL_PAGE_LIMIT;
              let largestPage = 0;
              let unresolvedBoundary = Number.POSITIVE_INFINITY;
              for (;;) {
                published.clear();
                const page = yield* transport.fetch(
                  relay,
                  wrapFilter({
                    since,
                    ...(until === null ? {} : { until }),
                    limit,
                  }),
                );
                const stored = page.filter((raw) => !published.has(raw.id));
                largestPage = Math.max(largestPage, stored.length);
                const fresh = page.filter((raw) => !delivered.has(raw.id));
                for (const raw of fresh) {
                  delivered.add(raw.id);
                  arrive({ relay, delivery: "backfill", raw });
                  if (options?.yieldDuringBackfill)
                    yield* Effect.sleep("1 millis");
                }
                if (stored.length === 0 && page.length > 0) continue;
                const times = stored
                  .map((raw) => raw.created_at)
                  .filter(Number.isInteger);
                if (times.length === 0) break;
                const oldest = Math.min(...times);
                if (until !== null && oldest >= until) {
                  // The whole page: a published wrap may have taken a stored one's place.
                  if (page.length >= largestPage) {
                    if (limit === BACKFILL_PAGE_LIMIT) {
                      limit *= 2;
                      continue;
                    }
                    unresolvedBoundary = Math.min(unresolvedBoundary, until);
                    unresolvedBoundaries.set(
                      relay,
                      Math.min(
                        unresolvedBoundaries.get(relay) ?? unresolvedBoundary,
                        unresolvedBoundary,
                      ),
                    );
                  }
                  until--;
                } else {
                  until = oldest;
                }
                limit = BACKFILL_PAGE_LIMIT;
                if (until < since) break;
              }
              if (Number.isFinite(unresolvedBoundary))
                unresolvedBoundaries.set(relay, unresolvedBoundary);
              else unresolvedBoundaries.delete(relay);
              walking.delete(relay);
              yield* advanceWhenSettled;
            });

          // The live subscription asks for one stored wrap only: some relays
          // never answer `limit: 0` with EOSE. Its EOSE starts the walk, so a
          // wrap published meanwhile arrives live. The phase is scoped to one
          // attempt: after a reconnect, wraps are backfill until the next EOSE.
          const subscribeAndWalk = (relay: RelayUrl) =>
            Effect.gen(function* () {
              const subscribed = yield* Deferred.make<void>();
              const published = new Set<string>();
              let eoseSeen = false;
              const live = transport.subscribe(
                relay,
                [wrapFilter({ since, limit: 1 })],
                (event) => {
                  if (walking.has(relay)) published.add(event.id);
                  arrive({
                    relay,
                    delivery: eoseSeen ? "live" : "backfill",
                    raw: event,
                  });
                },
                {
                  onEose: () => {
                    eoseSeen = true;
                    Deferred.doneUnsafe(subscribed, Exit.void);
                  },
                },
              );
              const backfill = Deferred.await(subscribed).pipe(
                Effect.andThen(walkBack(relay, published)),
                Effect.andThen(Effect.never),
              );
              yield* Effect.raceFirst(live, backfill);
            });

          const keepSubscribed = (relay: RelayUrl) => {
            let failedAttempts = 0;
            const afterAttempt = Effect.suspend(() => {
              if (!walking.has(relay)) {
                failedAttempts = 0;
                return Effect.void;
              }
              failedAttempts++;
              if (failedAttempts < MAX_FAILED_WALK_ATTEMPTS) return Effect.void;
              walking.delete(relay);
              inspector.emit(
                () =>
                  new InboxWalkGivenUp(
                    { relay, failedAttempts },
                    { disableChecks: true },
                  ),
              );
              return advanceWhenSettled;
            });
            return resubscribeForever(
              transport,
              Effect.andThen(
                Effect.exit(subscribeAndWalk(relay)),
                afterAttempt,
              ),
              resubscribeDelay,
            );
          };

          yield* Effect.forEach(relays, (relay) =>
            Effect.forkScoped(keepSubscribed(relay)),
          );

          const routed = (
            relay: RelayUrl,
            wrapId: WrapId | null,
            rumorKind: number | null,
            delivery: InboxDelivery,
            event: WrapInboxEvent,
            confirm: Pick<DeliveredInboxEvent, "ack" | "ackForNow">,
          ): Option.Option<DeliveredInboxEvent> => {
            inspector.emit(
              () =>
                new InboxRouted(
                  {
                    wrapId,
                    rumorKind,
                    delivery,
                    event: redactInspectorSecrets(event),
                  },
                  { disableChecks: true },
                ),
            );
            return Option.some({ relay, wrapId, delivery, event, ...confirm });
          };

          const processRaw = ({
            relay,
            delivery,
            raw,
          }: RawArrival): Effect.Effect<Option.Option<DeliveredInboxEvent>> =>
            Effect.gen(function* () {
              const wrapId = wrapIdOf(raw);
              if (
                wrapId !== null &&
                (seenWrapIds.has(wrapId) || (yield* handledWraps.has(wrapId)))
              ) {
                inspector.emit(
                  () =>
                    new InboxWrapDeduped({ wrapId }, { disableChecks: true }),
                );
                yield* settle(null);
                return Option.none();
              }
              const decoded = yield* decodeWrapEventEffect(
                raw,
                identity,
                sealKey,
              );
              if (decoded.wrap === null) {
                const { event } = decoded;
                const createdAt = createdAtOf(raw);
                if (event.reason === "signer-unavailable")
                  signerUnavailable = true;
                const final =
                  event.wrapId !== null &&
                  createdAt !== null &&
                  FINAL_DROP_REASONS.has(event.reason);
                return routed(
                  relay,
                  event.wrapId,
                  null,
                  delivery,
                  event,
                  confirmations(
                    null,
                    final ? { wrapId: event.wrapId, createdAt } : null,
                  ),
                );
              }
              const { wrap } = decoded;
              seenWrapIds.add(wrap.id);
              return routed(
                relay,
                wrap.id,
                decoded.rumorKind,
                delivery,
                decoded.event,
                confirmations(
                  wrap.created_at,
                  decoded.event._tag === "WrapDropped"
                    ? null
                    : { wrapId: wrap.id, createdAt: wrap.created_at },
                ),
              );
            });

          const events = Stream.fromQueue(rawWraps).pipe(
            Stream.mapEffect(processRaw),
            Stream.filter(Option.isSome),
            Stream.map(({ value }) => value),
          );

          return { events, caughtUp: Deferred.await(caughtUp) };
        });

      return { fetchWrapEvent, open } as const;
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}
