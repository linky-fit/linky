import {
  Array as Arr,
  Cause,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Filter,
  Layer,
  Option,
  Order,
  Predicate,
  Queue,
  Result,
  Schema as S,
  Stream,
  SubscriptionRef,
  type Scope,
} from "effect";
import * as D from "./domain";
import {
  LINKY_PUSH_MARKER_TAG,
  LINKY_PUSH_MARKER_VALUE,
} from "./internal/delivery";
import * as I from "./internal/plainEvent";
import { verifyNostrEvent } from "./internal/secp256k1";
import {
  makeNostrTransportSimplePool,
  NostrTransport,
  RelayPolicy,
} from "./services";

export type PushWrapFailure =
  | "malformed-event"
  | "wrong-kind"
  | "invalid-signature"
  | "missing-push-marker"
  | "unexpected-recipient-count";
export interface PushWrap {
  readonly wrapId: D.WrapId;
  readonly recipient: D.Pubkey;
  readonly createdAt: number;
}
const decodeWrap = S.decodeUnknownResult(
  S.Struct({ ...I.SignedWrapEvent.fields, kind: S.Int }),
);
const hasPushMarker = (raw: unknown) =>
  Predicate.isObject(raw) &&
  Array.isArray(raw.tags) &&
  raw.tags.some(
    (t) =>
      Array.isArray(t) &&
      t[0] === LINKY_PUSH_MARKER_TAG &&
      t[1] === LINKY_PUSH_MARKER_VALUE,
  );
export const decodePushWrap = (
  input: unknown,
): Result.Result<PushWrap, PushWrapFailure> => {
  if (!hasPushMarker(input)) return Result.fail("missing-push-marker");
  const d = decodeWrap(input);
  if (Result.isFailure(d)) return Result.fail("malformed-event");
  const w = d.success;
  if (w.kind !== 1059) return Result.fail("wrong-kind");
  if (!verifyNostrEvent(w)) return Result.fail("invalid-signature");
  const ps = [...new Set(I.tagValues(w.tags, "p").filter(D.isPubkey))];
  return ps.length === 1 && ps[0] !== undefined
    ? Result.succeed({
        wrapId: w.id,
        recipient: ps[0],
        createdAt: w.created_at,
      })
    : Result.fail("unexpected-recipient-count");
};
export interface DeliveredPushWrap {
  readonly delivery: D.InboxDelivery;
  readonly wrap: PushWrap;
}
export type PushRelayStatusEvent =
  | {
      readonly type: "attempt-ended";
      readonly relay: D.RelayUrl;
      readonly reason: string;
    }
  | { readonly type: "eose"; readonly relay: D.RelayUrl };
export interface PushInboxOptions {
  readonly recipients: Stream.Stream<ReadonlyArray<D.Pubkey>>;
  readonly lookback: Duration.Duration;
  readonly refreshInterval?: Duration.Duration;
  readonly resubscribeDelay?: Duration.Duration;
  readonly onInvalidWrap?: (failure: PushWrapFailure) => void;
  readonly onRelayStatus?: (event: PushRelayStatusEvent) => void;
}
const makePushInbox = Effect.gen(function* () {
  const transport = yield* NostrTransport;
  const relayPolicy = yield* RelayPolicy;
  const open = (
    o: PushInboxOptions,
  ): Effect.Effect<
    Stream.Stream<DeliveredPushWrap>,
    D.NoReadRelaysConfigured,
    Scope.Scope
  > =>
    Effect.gen(function* () {
      const relays = relayPolicy.readRelays;
      if (relays.length === 0) return yield* new D.NoReadRelaysConfigured();
      const rawWraps = yield* I.acquireStreamQueue(
        Queue.unbounded<
          { readonly delivery: D.InboxDelivery; readonly raw: unknown },
          Cause.Done
        >(),
      );
      const seen = I.makeSeenWrapIds(I.DEFAULT_SEEN_WRAP_IDS_CAPACITY);
      const refresh = o.refreshInterval ?? Duration.minutes(10);
      const resubDelay = o.resubscribeDelay ?? Duration.seconds(5);
      const lookbackSec = Math.floor(Duration.toMillis(o.lookback) / 1000);
      const watchRelay = (
        relay: D.RelayUrl,
        recipients: ReadonlyArray<D.Pubkey>,
        settled: Deferred.Deferred<void>,
      ) =>
        Effect.gen(function* () {
          const since = Math.max((yield* I.nowSeconds) - lookbackSec, 0);
          const chunks = Arr.chunksOf(recipients, 250);
          let left = chunks.length;
          const end = (reason: string) =>
            Effect.sync(() =>
              o.onRelayStatus?.({ type: "attempt-ended", relay, reason }),
            );
          const openChunk = (chunk: ReadonlyArray<D.Pubkey>) => {
            let eose = false;
            const onEv = (raw: unknown) =>
              void Queue.offerUnsafe(rawWraps, {
                delivery: eose ? "live" : "backfill",
                raw,
              });
            const onEose = () => {
              if (eose) return;
              eose = true;
              if (--left === 0) {
                o.onRelayStatus?.({ type: "eose", relay });
                Deferred.doneUnsafe(settled, Effect.void);
              }
            };
            const filter = { kinds: [1059], "#p": [...chunk], since, limit: 1 };
            return transport.subscribe(relay, [filter], onEv, {
              alreadyHaveEvent: (id) => seen.has(id),
              onEose,
            });
          };
          yield* Effect.raceAllFirst(chunks.map(openChunk)).pipe(
            Effect.tap(end),
            Effect.tapError((f) => end(f.detail ?? "relay unreachable")),
            Effect.asVoid,
            Effect.timeoutOrElse({
              duration: refresh,
              orElse: () => Effect.void,
            }),
          );
        }).pipe(Effect.ensuring(Deferred.succeed(settled, undefined)));
      let watching: ReadonlyArray<Fiber.Fiber<never>> = [];
      yield* o.recipients.pipe(
        Stream.map((r) => Arr.sort(Arr.dedupe(r), Order.String)),
        Stream.changesWith((a, b) => a.join() === b.join()),
        Stream.runForEach((recipients) =>
          Effect.gen(function* () {
            const prevs = watching;
            if (recipients.length === 0) {
              watching = [];
              return yield* Fiber.interruptAll(prevs);
            }
            watching = yield* Effect.forEach(relays, (relay, idx) =>
              Effect.gen(function* () {
                const settled = yield* Deferred.make<void>();
                const fiber = yield* Effect.forkScoped(
                  I.resubscribeForever(
                    watchRelay(relay, recipients, settled),
                    resubDelay,
                  ),
                );
                const prev = prevs[idx];
                if (prev !== undefined)
                  yield* Effect.raceFirst(
                    Deferred.await(settled),
                    Fiber.await(fiber),
                  ).pipe(
                    Effect.andThen(Fiber.interrupt(prev)),
                    Effect.forkScoped,
                  );
                return fiber;
              }),
            );
          }),
        ),
        Effect.forkScoped,
      );
      return Stream.fromQueue(rawWraps).pipe(
        Stream.filterMap(
          Filter.fromPredicateOption(({ delivery, raw }) => {
            if (
              Predicate.isObject(raw) &&
              typeof raw.id === "string" &&
              seen.has(raw.id)
            )
              return Option.none<DeliveredPushWrap>();
            return Result.match(decodePushWrap(raw), {
              onFailure: (f) => {
                if (f !== "missing-push-marker") o.onInvalidWrap?.(f);
                return Option.none();
              },
              onSuccess: (wrap) => {
                if (delivery === "live") {
                  if (seen.has(wrap.wrapId)) return Option.none();
                  seen.add(wrap.wrapId);
                }
                return Option.some({ delivery, wrap });
              },
            });
          }),
        ),
      );
    });
  return { open } as const;
});
export class PushInbox extends Context.Service<PushInbox>()(
  "linkstr/PushInbox",
  { make: makePushInbox },
) {
  static readonly layer = Layer.effect(this, this.make);
}
export interface PushInboxConfig {
  readonly allowInsecureLocalhost?: boolean | undefined;
  readonly readRelays: ReadonlyArray<D.RelayUrl>;
  readonly recipients: ReadonlyArray<D.Pubkey>;
  readonly lookbackSeconds: number;
  readonly transport?: Layer.Layer<NostrTransport> | undefined;
  readonly refreshInterval?: Duration.Duration | undefined;
  readonly resubscribeDelay?: Duration.Duration | undefined;
  readonly onInvalidWrap?: ((failure: PushWrapFailure) => void) | undefined;
  readonly onRelayStatus?: ((event: PushRelayStatusEvent) => void) | undefined;
  readonly onFatal?: ((message: string) => void) | undefined;
}
export interface PushInboxSubscription {
  readonly setRecipients: (recipients: ReadonlyArray<D.Pubkey>) => void;
  readonly close: () => Promise<void>;
}
export const watchPushInbox = (
  c: PushInboxConfig,
  onWrap: (event: DeliveredPushWrap) => void,
): PushInboxSubscription => {
  const recipients = Effect.runSync(SubscriptionRef.make(c.recipients));
  const fiber = Effect.runFork(
    Effect.gen(function* () {
      const evs = yield* (yield* PushInbox).open({
        recipients: SubscriptionRef.changes(recipients),
        lookback: Duration.seconds(c.lookbackSeconds),
        ...(c.refreshInterval ? { refreshInterval: c.refreshInterval } : {}),
        ...(c.resubscribeDelay ? { resubscribeDelay: c.resubscribeDelay } : {}),
        ...(c.onInvalidWrap ? { onInvalidWrap: c.onInvalidWrap } : {}),
        ...(c.onRelayStatus ? { onRelayStatus: c.onRelayStatus } : {}),
      });
      yield* Stream.runForEach(evs, (e) => Effect.sync(() => onWrap(e)));
    }).pipe(
      Effect.scoped,
      Effect.provide(
        PushInbox.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              RelayPolicy.fixed({ readRelays: c.readRelays, writeRelays: [] }),
              c.transport ??
                makeNostrTransportSimplePool({
                  allowInsecureLocalhost: c.allowInsecureLocalhost,
                }),
            ),
          ),
        ),
      ),
    ),
  );
  fiber.addObserver((exit) => {
    if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause))
      c.onFatal?.(Cause.pretty(exit.cause));
  });
  return {
    setRecipients: (next) =>
      Effect.runSync(SubscriptionRef.set(recipients, next)),
    close: () => Effect.runPromise(Fiber.interrupt(fiber).pipe(Effect.asVoid)),
  };
};
