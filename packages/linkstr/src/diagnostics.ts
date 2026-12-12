import {
  Cause,
  Context,
  Effect,
  Equal,
  Layer,
  Option,
  Queue,
  Schema as S,
  Stream,
  SubscriptionRef,
} from "effect";
import type { Filter } from "nostr-tools";
import * as D from "./domain";
import { acquireStreamQueue, SignedWrapEvent } from "./internal/plainEvent";
import { NostrTransport, type NostrTransportService } from "./services";

// --- Inspector ---
export class OperationSucceeded extends S.TaggedClass<OperationSucceeded>()(
  "OperationSucceeded",
  {
    name: S.String,
    params: S.Unknown,
    rumorId: D.RumorId,
    clientId: D.ClientId,
    sentAt: D.UnixSeconds,
    selfCopy: S.NullOr(D.WrapDelivery),
    recipientCopy: D.WrapDelivery,
  },
) {}
export class OperationFailed extends S.TaggedClass<OperationFailed>()(
  "OperationFailed",
  { name: S.String, params: S.Unknown, error: S.Unknown },
) {}
export class PlainOperationSucceeded extends S.TaggedClass<PlainOperationSucceeded>()(
  "PlainOperationSucceeded",
  {
    name: S.String,
    params: S.Unknown,
    eventIds: S.Array(S.Union([D.EventId, D.WrapId])),
    result: S.Unknown,
  },
) {}
export class WirePublished extends S.TaggedClass<WirePublished>()(
  "WirePublished",
  { wrapId: D.WrapId, wrap: S.Unknown, results: S.Array(D.RelayPublishResult) },
) {}
export class WirePlainPublished extends S.TaggedClass<WirePlainPublished>()(
  "WirePlainPublished",
  {
    eventId: D.EventId,
    kind: S.Int,
    event: S.Unknown,
    results: S.Array(D.RelayPublishResult),
  },
) {}
export class WireFetched extends S.TaggedClass<WireFetched>()("WireFetched", {
  relay: D.RelayUrl,
  filter: S.Unknown,
  events: S.Array(S.Unknown),
  detail: S.NullOr(S.String),
}) {}
export class WireSubscribed extends S.TaggedClass<WireSubscribed>()(
  "WireSubscribed",
  { relay: D.RelayUrl, filters: S.Array(S.Unknown) },
) {}
export class WireSubscriptionEnded extends S.TaggedClass<WireSubscriptionEnded>()(
  "WireSubscriptionEnded",
  { relay: D.RelayUrl, detail: S.NullOr(S.String) },
) {}
export class WireRequestResent extends S.TaggedClass<WireRequestResent>()(
  "WireRequestResent",
  { relay: D.RelayUrl, filters: S.Array(S.Unknown) },
) {}
export class WireEventReceived extends S.TaggedClass<WireEventReceived>()(
  "WireEventReceived",
  { relay: D.RelayUrl, event: S.Unknown },
) {}
export class InboxWrapDeduped extends S.TaggedClass<InboxWrapDeduped>()(
  "InboxWrapDeduped",
  { wrapId: D.WrapId },
) {}
export class InboxWalkGivenUp extends S.TaggedClass<InboxWalkGivenUp>()(
  "InboxWalkGivenUp",
  { relay: D.RelayUrl, failedAttempts: S.Int },
) {}
export class InboxRouted extends S.TaggedClass<InboxRouted>()("InboxRouted", {
  wrapId: S.NullOr(D.WrapId),
  rumorKind: S.NullOr(S.Int),
  delivery: D.InboxDelivery,
  event: S.Unknown,
}) {}
export class InboxEventUnconfirmed extends S.TaggedClass<InboxEventUnconfirmed>()(
  "InboxEventUnconfirmed",
  {
    wrapId: S.NullOr(D.WrapId),
    delivery: D.InboxDelivery,
    eventTag: S.String,
    error: S.String,
  },
) {}
export class ProfileWatchRouted extends S.TaggedClass<ProfileWatchRouted>()(
  "ProfileWatchRouted",
  { eventId: S.NullOr(D.EventId), kind: S.NullOr(S.Int), event: S.Unknown },
) {}
export type InspectorEvent =
  | OperationSucceeded
  | OperationFailed
  | PlainOperationSucceeded
  | WirePublished
  | WirePlainPublished
  | WireFetched
  | WireSubscribed
  | WireSubscriptionEnded
  | WireRequestResent
  | WireEventReceived
  | InboxWrapDeduped
  | InboxWalkGivenUp
  | InboxRouted
  | InboxEventUnconfirmed
  | ProfileWatchRouted;
export interface InspectorService {
  readonly emit: (build: () => InspectorEvent) => void;
  readonly events: Stream.Stream<InspectorEvent>;
}
const noop: InspectorService = { emit: () => {}, events: Stream.empty };
export class Inspector extends Context.Service<Inspector, InspectorService>()(
  "linkstr/Inspector",
) {
  static readonly live: Layer.Layer<Inspector> = Layer.effect(
    Inspector,
    Effect.map(
      acquireStreamQueue(Queue.sliding<InspectorEvent, Cause.Done>(1024)),
      (q) => ({
        emit: (build) => {
          try {
            Queue.offerUnsafe(q, build());
          } catch (error) {
            console.warn("linkstr inspector emission failed", error);
          }
        },
        events: Stream.fromQueue(q),
      }),
    ),
  );
  static readonly disabled: Layer.Layer<Inspector> = Layer.succeed(
    Inspector,
    noop,
  );
  static readonly orNoop: Effect.Effect<InspectorService> = Effect.map(
    Effect.serviceOption(Inspector),
    Option.getOrElse(() => noop),
  );
}
const decorateTransport = <I, Sv>(
  transport: Layer.Layer<NostrTransport>,
  svc: Context.Service<I, Sv>,
  wrap: (inner: NostrTransportService, s: Sv) => NostrTransportService,
): Layer.Layer<NostrTransport> =>
  Layer.effect(
    NostrTransport,
    Effect.map(
      Effect.all([NostrTransport, Effect.serviceOption(svc)]),
      ([inner, opt]) =>
        Option.match(opt, {
          onNone: () => inner,
          onSome: (s) => wrap(inner, s),
        }),
    ),
  ).pipe(Layer.provide(transport));
export const inspectTransport = (transport: Layer.Layer<NostrTransport>) =>
  decorateTransport(transport, Inspector, (inner, ins) => {
    const sync = (fn: () => InspectorEvent) => Effect.sync(() => ins.emit(fn));
    const ended = (relay: D.RelayUrl, detail: string | null) =>
      sync(
        () =>
          new WireSubscriptionEnded({ relay, detail }, { disableChecks: true }),
      );
    const resent =
      (relay: D.RelayUrl, filters: ReadonlyArray<Filter>, next?: () => void) =>
      () => {
        ins.emit(
          () =>
            new WireRequestResent({ relay, filters }, { disableChecks: true }),
        );
        next?.();
      };
    return {
      publish: (rs, ev) =>
        inner
          .publish(rs, ev)
          .pipe(
            Effect.tap((results) =>
              sync(() =>
                ev instanceof SignedWrapEvent
                  ? new WirePublished(
                      { wrapId: ev.id, wrap: ev, results },
                      { disableChecks: true },
                    )
                  : new WirePlainPublished(
                      { eventId: ev.id, kind: ev.kind, event: ev, results },
                      { disableChecks: true },
                    ),
              ),
            ),
          ),
      subscribe: (relay, filters, onEvent, o) =>
        Effect.suspend(() => {
          ins.emit(
            () =>
              new WireSubscribed({ relay, filters }, { disableChecks: true }),
          );
          return inner.subscribe(
            relay,
            filters,
            (event) => {
              ins.emit(
                () =>
                  new WireEventReceived(
                    { relay, event },
                    { disableChecks: true },
                  ),
              );
              onEvent(event);
            },
            {
              ...o,
              onRequestResent: resent(relay, filters, o?.onRequestResent),
            },
          );
        }).pipe(
          Effect.tap((d) => ended(relay, d)),
          Effect.tapError((e) => ended(relay, e.detail)),
        ),
      fetch: (relay, filter, o) =>
        inner
          .fetch(relay, filter, {
            ...o,
            onRequestResent: resent(relay, [filter], o?.onRequestResent),
          })
          .pipe(
            Effect.tap((events) =>
              sync(
                () =>
                  new WireFetched(
                    { relay, filter, events, detail: null },
                    { disableChecks: true },
                  ),
              ),
            ),
            Effect.tapError((e) =>
              sync(
                () =>
                  new WireFetched(
                    { relay, filter, events: [], detail: e.detail },
                    { disableChecks: true },
                  ),
              ),
            ),
          ),
      ...(inner.connect === undefined ? {} : { connect: inner.connect }),
    };
  });

// --- RelayHealth ---
export const RelayConnectionState = S.Literals([
  "connecting",
  "connected",
  "unreachable",
]);
export type RelayConnectionState = typeof RelayConnectionState.Type;
export class RelayPublishOutcome extends S.Class<RelayPublishOutcome>(
  "RelayPublishOutcome",
)({ at: D.UnixSeconds, accepted: S.Boolean, detail: S.NullOr(S.String) }) {}
export class RelayHealthState extends S.Class<RelayHealthState>(
  "RelayHealthState",
)({
  state: RelayConnectionState,
  detail: S.NullOr(S.String),
  lastSeenAt: S.NullOr(D.UnixSeconds),
  lastErrorAt: S.NullOr(D.UnixSeconds),
  lastPublish: S.NullOr(RelayPublishOutcome),
}) {}
export type RelayHealthSnapshot = ReadonlyMap<D.RelayUrl, RelayHealthState>;
export interface RelayHealthService {
  readonly current: Effect.Effect<RelayHealthSnapshot>;
  readonly changes: Stream.Stream<RelayHealthSnapshot>;
  readonly reportSubscribing: (relay: D.RelayUrl) => void;
  readonly reportSeen: (relay: D.RelayUrl) => void;
  readonly reportUnreachable: (
    relay: D.RelayUrl,
    detail: string | null,
  ) => void;
  readonly reportPublishResult: (result: D.RelayPublishResult) => void;
}
const blank = new RelayHealthState({
  state: "connecting",
  detail: null,
  lastSeenAt: null,
  lastErrorAt: null,
  lastPublish: null,
});
const nowSec = () =>
  D.UnixSeconds.make(Math.max(1, Math.floor(Date.now() / 1000)));
export class RelayHealth extends Context.Service<
  RelayHealth,
  RelayHealthService
>()("linkstr/RelayHealth") {
  static readonly live: Layer.Layer<RelayHealth> = Layer.effect(
    RelayHealth,
    Effect.map(SubscriptionRef.make<RelayHealthSnapshot>(new Map()), (ref) => {
      const patch = (
        relay: D.RelayUrl,
        fn: (c: RelayHealthState) => Partial<RelayHealthState> | null,
      ) =>
        Effect.runSync(
          Effect.flatMap(SubscriptionRef.get(ref), (snap) => {
            const c = snap.get(relay) ?? blank;
            const delta = fn(c);
            const next =
              delta === null ? c : new RelayHealthState({ ...c, ...delta });
            return snap.has(relay) && Equal.equals(c, next)
              ? Effect.void
              : SubscriptionRef.set(ref, new Map(snap).set(relay, next));
          }),
        );
      return {
        current: SubscriptionRef.get(ref),
        changes: SubscriptionRef.changes(ref),
        reportSubscribing: (r) =>
          patch(r, (c) =>
            c.state === "connected" ? null : { state: "connecting" },
          ),
        reportSeen: (r) =>
          patch(r, () => ({
            state: "connected",
            detail: null,
            lastSeenAt: nowSec(),
          })),
        reportUnreachable: (r, detail) =>
          patch(r, () => ({
            state: "unreachable",
            detail,
            lastErrorAt: nowSec(),
          })),
        reportPublishResult: (res) =>
          patch(res.relay, () => {
            const at = nowSec();
            const lastPublish = new RelayPublishOutcome({
              at,
              accepted: res.accepted,
              detail: res.detail,
            });
            return res.accepted
              ? {
                  state: "connected",
                  detail: null,
                  lastSeenAt: at,
                  lastPublish,
                }
              : { lastErrorAt: at, lastPublish };
          }),
      };
    }),
  );
}
export const observeTransport = (transport: Layer.Layer<NostrTransport>) =>
  decorateTransport(transport, RelayHealth, (inner, h) => ({
    publish: (rs, ev) =>
      inner.publish(rs, ev).pipe(
        Effect.tap((res) =>
          Effect.sync(() => {
            for (const r of res) h.reportPublishResult(r);
          }),
        ),
      ),
    subscribe: (relay, filters, onEvent, o) =>
      Effect.suspend(() => {
        h.reportSubscribing(relay);
        return inner.subscribe(
          relay,
          filters,
          (e) => {
            h.reportSeen(relay);
            onEvent(e);
          },
          {
            ...o,
            onEose: () => {
              h.reportSeen(relay);
              o?.onEose?.();
            },
          },
        );
      }).pipe(
        Effect.tap((r) => Effect.sync(() => h.reportUnreachable(relay, r))),
        Effect.tapError((e) =>
          Effect.sync(() => h.reportUnreachable(relay, e.detail)),
        ),
      ),
    fetch: (relay, filter, o) =>
      inner.fetch(relay, filter, o).pipe(
        Effect.tap(() => Effect.sync(() => h.reportSeen(relay))),
        Effect.tapError((e) =>
          Effect.sync(() => h.reportUnreachable(relay, e.detail)),
        ),
      ),
    ...(inner.connect === undefined ? {} : { connect: inner.connect }),
  }));
