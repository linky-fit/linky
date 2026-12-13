import * as Ef from "effect";
import { Duration as Dur, Effect as E, Option as O, Result as R } from "effect";
import { Schema as S, Stream, SubscriptionRef as SR } from "effect";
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
  type NostrTransportService,
  type RelayPolicyService,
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
  Ef.Predicate.isObject(raw) &&
  Array.isArray(raw.tags) &&
  raw.tags.some(
    (t) =>
      Array.isArray(t) &&
      t[0] === LINKY_PUSH_MARKER_TAG &&
      t[1] === LINKY_PUSH_MARKER_VALUE,
  );
export const decodePushWrap = (
  input: unknown,
): R.Result<PushWrap, PushWrapFailure> => {
  if (!hasPushMarker(input)) return R.fail("missing-push-marker");
  const d = decodeWrap(input);
  if (R.isFailure(d)) return R.fail("malformed-event");
  const w = d.success;
  if (w.kind !== 1059) return R.fail("wrong-kind");
  if (!verifyNostrEvent(w)) return R.fail("invalid-signature");
  const ps = [...new Set(I.tagValues(w.tags, "p").filter(D.isPubkey))];
  return ps.length === 1 && ps[0]
    ? R.succeed({ wrapId: w.id, recipient: ps[0], createdAt: w.created_at })
    : R.fail("unexpected-recipient-count");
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
  readonly lookback: Dur.Duration;
  readonly refreshInterval?: Dur.Duration;
  readonly resubscribeDelay?: Dur.Duration;
  readonly onInvalidWrap?: (failure: PushWrapFailure) => void;
  readonly onRelayStatus?: (event: PushRelayStatusEvent) => void;
}
type RawPush = { readonly delivery: D.InboxDelivery; readonly raw: unknown };
const openPushInbox = (
  transport: NostrTransportService,
  relayPolicy: RelayPolicyService,
  o: PushInboxOptions,
): E.Effect<
  Stream.Stream<DeliveredPushWrap>,
  D.NoReadRelaysConfigured,
  Ef.Scope.Scope
> =>
  E.gen(function* () {
    const relays = relayPolicy.readRelays;
    if (relays.length === 0) return yield* new D.NoReadRelaysConfigured();
    const rawWraps = yield* I.acquireStreamQueue(
      Ef.Queue.unbounded<RawPush, Ef.Cause.Done>(),
    );
    const seen = I.makeSeenWrapIds(I.DEFAULT_SEEN_WRAP_IDS_CAPACITY);
    const refresh = o.refreshInterval ?? Dur.minutes(10);
    const resubDelay = o.resubscribeDelay ?? Dur.seconds(5);
    const lookbackSec = Math.floor(Dur.toMillis(o.lookback) / 1000);
    const watchRelay = (
      relay: D.RelayUrl,
      recipients: ReadonlyArray<D.Pubkey>,
      settled: Ef.Deferred.Deferred<void>,
    ) =>
      E.gen(function* () {
        const since = Math.max((yield* I.nowSeconds) - lookbackSec, 0);
        const chunks = I.chunkBy(recipients, 250);
        let left = chunks.length;
        const end = (reason: string) =>
          E.sync(() =>
            o.onRelayStatus?.({ type: "attempt-ended", relay, reason }),
          );
        const subChunk = (chunk: Array<D.Pubkey>) => {
          let eose = false;
          const onEv = (raw: unknown) =>
            void Ef.Queue.offerUnsafe(rawWraps, {
              delivery: eose ? "live" : "backfill",
              raw,
            });
          const onEose = () => {
            if (eose) return;
            eose = true;
            if (--left === 0) {
              o.onRelayStatus?.({ type: "eose", relay });
              Ef.Deferred.doneUnsafe(settled, E.void);
            }
          };
          return transport.subscribe(
            relay,
            [{ kinds: [1059], "#p": chunk, since, limit: 1 }],
            onEv,
            { alreadyHaveEvent: seen.has, onEose },
          );
        };
        yield* E.raceAllFirst(chunks.map(subChunk)).pipe(
          E.tap(end),
          E.tapError((f) => end(f.detail ?? "relay unreachable")),
          E.asVoid,
          E.timeoutOrElse({ duration: refresh, orElse: () => E.void }),
        );
      }).pipe(E.ensuring(Ef.Deferred.succeed(settled, undefined)));
    let watching: ReadonlyArray<Ef.Fiber.Fiber<never>> = [];
    yield* o.recipients.pipe(
      Stream.map((r) => Ef.Array.sort(Ef.Array.dedupe(r), Ef.Order.String)),
      Stream.changesWith((a, b) => a.join() === b.join()),
      Stream.runForEach((recipients) =>
        E.gen(function* () {
          const prevs = watching;
          if (recipients.length === 0) {
            watching = [];
            return yield* Ef.Fiber.interruptAll(prevs);
          }
          watching = yield* E.forEach(relays, (relay, idx) =>
            E.gen(function* () {
              const settled = yield* Ef.Deferred.make<void>();
              const fiber = yield* E.forkScoped(
                I.resubscribeForever(
                  watchRelay(relay, recipients, settled),
                  resubDelay,
                ),
              );
              const prev = prevs[idx];
              if (prev)
                yield* E.raceFirst(
                  Ef.Deferred.await(settled),
                  Ef.Fiber.await(fiber),
                ).pipe(E.andThen(Ef.Fiber.interrupt(prev)), E.forkScoped);
              return fiber;
            }),
          );
        }),
      ),
      E.forkScoped,
    );
    return Stream.fromQueue(rawWraps).pipe(
      Stream.filterMap(
        Ef.Filter.fromPredicateOption(({ delivery, raw }) => {
          if (
            Ef.Predicate.isObject(raw) &&
            typeof raw.id === "string" &&
            seen.has(raw.id)
          )
            return O.none<DeliveredPushWrap>();
          const dec = decodePushWrap(raw);
          if (R.isFailure(dec)) {
            if (dec.failure !== "missing-push-marker")
              o.onInvalidWrap?.(dec.failure);
            return O.none();
          }
          if (delivery === "live") {
            if (seen.has(dec.success.wrapId)) return O.none();
            seen.add(dec.success.wrapId);
          }
          return O.some({ delivery, wrap: dec.success });
        }),
      ),
    );
  });
export class PushInbox extends Ef.Context.Service<PushInbox>()(
  "linkstr/PushInbox",
  {
    make: E.map(
      E.all([NostrTransport, RelayPolicy]),
      ([tr, rp]) =>
        ({ open: (o: PushInboxOptions) => openPushInbox(tr, rp, o) }) as const,
    ),
  },
) {
  static readonly layer = Ef.Layer.effect(this, this.make);
}
export interface PushInboxConfig {
  readonly allowInsecureLocalhost?: boolean | undefined;
  readonly readRelays: ReadonlyArray<D.RelayUrl>;
  readonly recipients: ReadonlyArray<D.Pubkey>;
  readonly lookbackSeconds: number;
  readonly transport?: Ef.Layer.Layer<NostrTransport> | undefined;
  readonly refreshInterval?: Dur.Duration | undefined;
  readonly resubscribeDelay?: Dur.Duration | undefined;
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
  const recipients = E.runSync(SR.make(c.recipients));
  const tr =
    c.transport ??
    makeNostrTransportSimplePool({
      allowInsecureLocalhost: c.allowInsecureLocalhost,
    });
  const layer = PushInbox.layer.pipe(
    Ef.Layer.provide(
      Ef.Layer.mergeAll(
        RelayPolicy.fixed({ readRelays: c.readRelays, writeRelays: [] }),
        tr,
      ),
    ),
  );
  const fiber = E.runFork(
    E.gen(function* () {
      const evs = yield* (yield* PushInbox).open({
        recipients: SR.changes(recipients),
        lookback: Dur.seconds(c.lookbackSeconds),
        ...(c.refreshInterval ? { refreshInterval: c.refreshInterval } : {}),
        ...(c.resubscribeDelay ? { resubscribeDelay: c.resubscribeDelay } : {}),
        ...(c.onInvalidWrap ? { onInvalidWrap: c.onInvalidWrap } : {}),
        ...(c.onRelayStatus ? { onRelayStatus: c.onRelayStatus } : {}),
      });
      yield* Stream.runForEach(evs, (e) => E.sync(() => onWrap(e)));
    }).pipe(E.scoped, E.provide(layer)),
  );
  fiber.addObserver((exit) => {
    if (Ef.Exit.isFailure(exit) && !Ef.Cause.hasInterruptsOnly(exit.cause))
      c.onFatal?.(Ef.Cause.pretty(exit.cause));
  });
  return {
    setRecipients: (next) => E.runSync(SR.set(recipients, next)),
    close: () => E.runPromise(Ef.Fiber.interrupt(fiber).pipe(E.asVoid)),
  };
};
