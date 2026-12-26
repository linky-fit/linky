import {
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Queue,
  Result,
  Schema,
  Semaphore,
  Stream,
} from "effect";
import type { Cause, Scope } from "effect";
import type { PlainEventReceipt } from "../domain/delivery";
import type { NoRelayAcceptedEvent } from "../domain/errors";
import { NoReadRelaysConfigured } from "../domain/errors";
import type { Pubkey, UnixSeconds } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import { ProfileWatchRouted } from "../inspector/events";
import { inspectPlainOperation } from "../internal/inspectPlainOperation";
import type { SignedPlainEvent } from "../internal/nostrEvent";
import { replacementDate, sendPlainEvent } from "../internal/plainDelivery";
import {
  decodeUnverifiedPlainEvent,
  signPlainEvent,
} from "../internal/plainEvent";
import { redactInspectorSecrets } from "../internal/redactInspectorSecrets";
import { nip44ConversationKey, verifyNostrEvent } from "../internal/secp256k1";
import { acquireStreamQueue } from "../internal/streamQueue";
import { watchAuthors } from "../internal/watchAuthors";
import { makeTimeSlicedYield } from "../internal/yield";
import { LinkstrIdentity } from "../services/LinkstrIdentity";
import { NostrTransport } from "../services/NostrTransport";
import { RelayPolicy } from "../services/RelayPolicy";
import { WatchCoverageStore } from "../watch/WatchCoverageStore";
import {
  decodeListingsEvent,
  encodeListingsEvents,
  LISTINGS_KIND,
} from "./codec";
import type { ListingsDraft } from "./domain";
import { ListingsEventDropped, ListingsUpdated } from "./events";

export interface ListingsWatchOptions {
  /** Base delay of the per-relay resubscribe backoff. */
  readonly resubscribeDelay?: Duration.Duration;
  /**
   * Optional already-verified `created_at` watermark per author from
   * persistent cache; events at or before it are dropped as stale before
   * verifying their signature or decrypting their payload.
   */
  readonly knownUpdatedAt?: (pubkey: Pubkey) => number | undefined;
}

const DEFAULT_RESUBSCRIBE_DELAY = Duration.seconds(5);

export interface ListingsPublishOptions {
  /**
   * A publish for many recipients pauses so the screen can draw. Resolve this
   * when the app goes to the background, where the OS may hold timers back:
   * the rest is then encoded and sent without a pause.
   */
  readonly hurry?: Promise<void>;
  /** Asked once everything is encoded and signed; unless it answers true, nothing is sent. */
  readonly confirm?: () => Promise<boolean>;
  /** Asked right before each event goes to the transport, with nothing in between; on false neither it nor a later one is sent. */
  readonly isCurrent?: () => boolean;
}

/** The draft changed before all of it was sent: publish the new one, which replaces what was. */
export class ListingsDraftOutdated extends Schema.TaggedError<ListingsDraftOutdated>()(
  "ListingsDraftOutdated",
  {},
) {}

/** Encoding and signing pause after this long, so the screen can draw. */
const PUBLISH_SLICE_MS = 16;

/**
 * Listings (kind 34133): the addressable event in which an author shares
 * cash intent and listings with chosen contacts only, split into chunks when
 * one event would be too large. `publish` replaces the author's chunks on
 * every write relay and fails unless every chunk reached a relay; `watch`
 * follows a pubkey set and surfaces each author's newest document read
 * through the chunk that carries this identity's slot,
 * newest-wins per author within the session. `watch` is a scoped resource;
 * watching a different set means closing the scope and calling it again.
 */
export class Listings extends Context.Service<Listings>()("linkstr/Listings", {
  make: Effect.gen(function* () {
    const context = {
      identity: yield* LinkstrIdentity,
      transport: yield* NostrTransport,
      relayPolicy: yield* RelayPolicy,
    };
    const coverageStore = yield* WatchCoverageStore.orInMemory;
    const inspector = yield* Inspector.orNoop;

    const publications = Semaphore.makeUnsafe(1);
    let publishedAt: UnixSeconds | undefined;
    // Of the last publish's recipients, so the next one derives only new ones; secret, so they go with the identity's runtime.
    let conversationKeys = new Map<Pubkey, Uint8Array>();
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => conversationKeys.clear()),
    );
    const encode = (
      draft: ListingsDraft,
      yieldWhenBusy: Effect.Effect<void>,
    ) => {
      const known = conversationKeys;
      const used = new Map<Pubkey, Uint8Array>();
      conversationKeys = used;
      return encodeListingsEvents(
        draft,
        (recipient) => {
          const key =
            known.get(recipient) ??
            nip44ConversationKey(context.identity.secretKey, recipient);
          used.set(recipient, key);
          return key;
        },
        yieldWhenBusy,
      );
    };
    const publish = (
      draft: ListingsDraft,
      options?: ListingsPublishOptions,
    ): Effect.Effect<
      ReadonlyArray<PlainEventReceipt>,
      NoRelayAcceptedEvent | ListingsDraftOutdated
    > =>
      publications.withPermit(
        Effect.gen(function* () {
          const yieldWhenBusy = makeTimeSlicedYield(
            PUBLISH_SLICE_MS,
            options?.hurry,
          );
          const templates = yield* encode(draft, yieldWhenBusy);
          const sentAt = yield* replacementDate(publishedAt);
          // Set before sending: a publish that fails halfway may still have replaced some chunks.
          publishedAt = sentAt;
          const events: Array<SignedPlainEvent> = [];
          for (const template of templates) {
            events.push(
              signPlainEvent(template, sentAt, context.identity.secretKey),
            );
            yield* yieldWhenBusy;
          }
          const { confirm, isCurrent } = options ?? {};
          if (confirm && !(yield* Effect.promise(confirm)))
            return yield* new ListingsDraftOutdated();
          // Nothing may pause from here on, so that all events go out for the draft just confirmed.
          const receipts = yield* Effect.forEach(
            events,
            (event) =>
              Effect.gen(function* () {
                if (isCurrent?.() === false)
                  return yield* new ListingsDraftOutdated();
                return yield* sendPlainEvent(context, event);
              }),
            { concurrency: "unbounded" },
          );
          return {
            result: receipts,
            eventIds: receipts.map((receipt) => receipt.eventId),
          };
        }).pipe(
          inspectPlainOperation(inspector, "listings.publish", {
            cash: draft.document.cash,
            listings: draft.document.listings.length,
            passedOn: draft.document.passedOn?.length ?? 0,
            audiences: draft.audiences.map((audience) => ({
              listings: audience.listings.length,
              recipients: audience.recipients.length,
            })),
            recipients: draft.recipients.length,
          }),
        ),
      );

    const watch = (
      pubkeys: ReadonlyArray<Pubkey>,
      options?: ListingsWatchOptions,
    ): Effect.Effect<
      Stream.Stream<ListingsUpdated>,
      NoReadRelaysConfigured,
      Scope.Scope
    > =>
      Effect.gen(function* () {
        const relays = context.relayPolicy.readRelays;
        if (relays.length === 0) return yield* new NoReadRelaysConfigured();
        if (pubkeys.length === 0) return Stream.empty;
        const resubscribeDelay =
          options?.resubscribeDelay ?? DEFAULT_RESUBSCRIBE_DELAY;

        const watched = new Set<Pubkey>(pubkeys);
        const steps = yield* acquireStreamQueue(
          Queue.unbounded<
            Effect.Effect<Option.Option<ListingsUpdated>>,
            Cause.Done
          >(),
        );

        const newestSeen = new Map<Pubkey, number>();
        const yieldWhenBusy = makeTimeSlicedYield();
        const isStale = (event: SignedPlainEvent): boolean => {
          const seen = newestSeen.get(event.pubkey);
          const cached = options?.knownUpdatedAt?.(event.pubkey);
          const best =
            seen !== undefined && cached !== undefined
              ? Math.max(seen, cached)
              : (seen ?? cached);
          return best !== undefined && event.created_at <= best;
        };

        const emitRouted = (
          event: SignedPlainEvent | null,
          routed: ListingsUpdated | ListingsEventDropped,
        ) => {
          inspector.emit(
            () =>
              new ProfileWatchRouted(
                {
                  eventId: event?.id ?? null,
                  kind: event?.kind ?? null,
                  event: redactInspectorSecrets(routed),
                },
                { disableChecks: true },
              ),
          );
        };

        const processRaw = (
          raw: unknown,
        ): Effect.Effect<Option.Option<ListingsUpdated>> =>
          Effect.gen(function* () {
            const decoded = decodeUnverifiedPlainEvent(raw);
            if (Result.isFailure(decoded)) {
              emitRouted(
                null,
                new ListingsEventDropped({
                  eventId: null,
                  reason: decoded.failure,
                }),
              );
              return Option.none();
            }
            const event = decoded.success;
            if (!watched.has(event.pubkey)) {
              emitRouted(
                event,
                new ListingsEventDropped({
                  eventId: event.id,
                  reason: "unwatched-author",
                }),
              );
              return Option.none();
            }
            if (isStale(event)) {
              emitRouted(
                event,
                new ListingsEventDropped({
                  eventId: event.id,
                  reason: "stale",
                }),
              );
              return Option.none();
            }
            const valid = verifyNostrEvent(event);
            yield* yieldWhenBusy;
            if (!valid) {
              emitRouted(
                null,
                new ListingsEventDropped({
                  eventId: null,
                  reason: "invalid-signature",
                }),
              );
              return Option.none();
            }
            const routed = Result.map(
              decodeListingsEvent(event, context.identity.secretKey),
              ({ document, reachesReader }) =>
                new ListingsUpdated({
                  pubkey: event.pubkey,
                  document,
                  reachesReader,
                  updatedAt: event.created_at,
                }),
            );
            if (Result.isFailure(routed)) {
              emitRouted(
                event,
                new ListingsEventDropped({
                  eventId: event.id,
                  reason: routed.failure,
                }),
              );
              return Option.none();
            }
            const fact = routed.success;
            newestSeen.set(event.pubkey, event.created_at);
            emitRouted(event, fact);
            return Option.some(fact);
          });

        yield* watchAuthors({
          transport: context.transport,
          coverageStore,
          relays,
          kind: LISTINGS_KIND,
          authors: [...watched],
          resubscribeDelay,
          cachedUpdatedAt: (author) => options?.knownUpdatedAt?.(author),
          seenUpdatedAt: (author) => newestSeen.get(author),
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

    return { publish, watch } as const;
  }),
}) {
  static readonly layer = Layer.effect(this, this.make);
}
