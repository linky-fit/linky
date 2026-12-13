import {
  Context,
  Effect as E,
  Equal,
  Layer,
  Option as O,
  Queue as Q,
  Schema as S,
  Stream,
  SubscriptionRef as SR,
  type Cause,
} from "effect";
import type { Event as NTEv, Filter } from "nostr-tools";
import * as D from "./domain";
import { acquireStreamQueue, SignedWrapEvent } from "./internal/plainEvent";
import { NostrTransport, type NostrTransportService } from "./services";

const op = { name: S.String, params: S.Unknown } as const;
const rf = { relay: D.RelayUrl, filters: S.Array(S.Unknown) } as const;
const rd = { relay: D.RelayUrl, detail: S.NullOr(S.String) } as const;
const pr = S.Array(D.RelayPublishResult);
type RUrl = D.RelayUrl;
type NTr = Layer.Layer<NostrTransport>;
const dc = { disableChecks: true } as const;

// --- Inspector ---
export class OperationSucceeded extends S.TaggedClass<OperationSucceeded>()(
  "OperationSucceeded",
  {
    ...op,
    rumorId: D.RumorId,
    clientId: D.ClientId,
    sentAt: D.UnixSeconds,
    selfCopy: S.NullOr(D.WrapDelivery),
    recipientCopy: D.WrapDelivery,
  },
) {}
export class OperationFailed extends S.TaggedClass<OperationFailed>()(
  "OperationFailed",
  { ...op, error: S.Unknown },
) {}
export class PlainOperationSucceeded extends S.TaggedClass<PlainOperationSucceeded>()(
  "PlainOperationSucceeded",
  {
    ...op,
    eventIds: S.Array(S.Union([D.EventId, D.WrapId])),
    result: S.Unknown,
  },
) {}
export class WirePublished extends S.TaggedClass<WirePublished>()(
  "WirePublished",
  { wrapId: D.WrapId, wrap: S.Unknown, results: pr },
) {}
export class WirePlainPublished extends S.TaggedClass<WirePlainPublished>()(
  "WirePlainPublished",
  { eventId: D.EventId, kind: S.Int, event: S.Unknown, results: pr },
) {}
export class WireFetched extends S.TaggedClass<WireFetched>()("WireFetched", {
  ...rd,
  filter: S.Unknown,
  events: S.Array(S.Unknown),
}) {}
export class WireSubscribed extends S.TaggedClass<WireSubscribed>()(
  "WireSubscribed",
  rf,
) {}
export class WireSubscriptionEnded extends S.TaggedClass<WireSubscriptionEnded>()(
  "WireSubscriptionEnded",
  rd,
) {}
export class WireRequestResent extends S.TaggedClass<WireRequestResent>()(
  "WireRequestResent",
  rf,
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
const makeIns = E.map(
  acquireStreamQueue(Q.sliding<InspectorEvent, Cause.Done>(1024)),
  (q) => ({
    emit: (build: () => InspectorEvent) => {
      try {
        Q.offerUnsafe(q, build());
      } catch {
        console.warn("linkstr inspector emission failed");
      }
    },
    events: Stream.fromQueue(q),
  }),
);
export class Inspector extends Context.Service<Inspector, InspectorService>()(
  "linkstr/Inspector",
) {
  static readonly live: Layer.Layer<Inspector> = Layer.effect(
    Inspector,
    makeIns,
  );
  static readonly disabled: Layer.Layer<Inspector> = Layer.succeed(
    Inspector,
    noop,
  );
  static readonly orNoop: E.Effect<InspectorService> = E.map(
    E.serviceOption(Inspector),
    O.getOrElse(() => noop),
  );
}
const decorate = <I, Sv>(
  tr: NTr,
  svc: Context.Service<I, Sv>,
  wrap: (i: NostrTransportService, s: Sv) => NostrTransportService,
): NTr =>
  Layer.effect(
    NostrTransport,
    E.map(E.all([NostrTransport, E.serviceOption(svc)]), ([i, o]) =>
      O.isSome(o) ? wrap(i, o.value) : i,
    ),
  ).pipe(Layer.provide(tr));
const wrapIns = (
  inner: NostrTransportService,
  ins: InspectorService,
): NostrTransportService => {
  const sync = (fn: () => InspectorEvent) => E.sync(() => ins.emit(fn));
  const ended = (relay: RUrl, detail: string | null) =>
    sync(() => new WireSubscriptionEnded({ relay, detail }, dc));
  const fetched = (
    relay: RUrl,
    filter: Filter,
    events: ReadonlyArray<NTEv>,
    detail: string | null,
  ) => sync(() => new WireFetched({ relay, filter, events, detail }, dc));
  const resent =
    (relay: RUrl, filters: ReadonlyArray<Filter>, next?: () => void) => () => {
      ins.emit(
        () =>
          new WireRequestResent({ relay, filters }, { disableChecks: true }),
      );
      next?.();
    };
  return {
    ...inner,
    publish: (rs, ev) =>
      E.tap(inner.publish(rs, ev), (results) =>
        sync(() =>
          ev instanceof SignedWrapEvent
            ? new WirePublished({ wrapId: ev.id, wrap: ev, results }, dc)
            : new WirePlainPublished(
                { eventId: ev.id, kind: ev.kind, event: ev, results },
                dc,
              ),
        ),
      ),
    subscribe: (relay, filters, onEv, o) =>
      E.suspend(() => {
        ins.emit(
          () => new WireSubscribed({ relay, filters }, { disableChecks: true }),
        );
        const onEvent = (event: NTEv) => {
          ins.emit(
            () =>
              new WireEventReceived({ relay, event }, { disableChecks: true }),
          );
          onEv(event);
        };
        return inner.subscribe(relay, filters, onEvent, {
          ...o,
          onRequestResent: resent(relay, filters, o?.onRequestResent),
        });
      }).pipe(
        E.tap((d) => ended(relay, d)),
        E.tapError((e) => ended(relay, e.detail)),
      ),
    fetch: (relay, filter, o) =>
      inner
        .fetch(relay, filter, {
          ...o,
          onRequestResent: resent(relay, [filter], o?.onRequestResent),
        })
        .pipe(
          E.tap((evs) => fetched(relay, filter, evs, null)),
          E.tapError((e) => fetched(relay, filter, [], e.detail)),
        ),
  };
};
export const inspectTransport = (transport: NTr) =>
  decorate(transport, Inspector, wrapIns);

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
export type RelayHealthSnapshot = ReadonlyMap<RUrl, RelayHealthState>;
export interface RelayHealthService {
  readonly current: E.Effect<RelayHealthSnapshot>;
  readonly changes: Stream.Stream<RelayHealthSnapshot>;
  readonly reportSubscribing: (relay: RUrl) => void;
  readonly reportSeen: (relay: RUrl) => void;
  readonly reportUnreachable: (relay: RUrl, detail: string | null) => void;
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
const makeHealth = E.map(SR.make<RelayHealthSnapshot>(new Map()), (ref) => {
  const patch = (
    r: RUrl,
    fn: (c: RelayHealthState) => Partial<RelayHealthState> | null,
  ) =>
    E.runSync(
      E.flatMap(SR.get(ref), (snap) => {
        const c = snap.get(r) ?? blank;
        const d = fn(c);
        const next = d === null ? c : new RelayHealthState({ ...c, ...d });
        return snap.has(r) && Equal.equals(c, next)
          ? E.void
          : SR.set(ref, new Map(snap).set(r, next));
      }),
    );
  return {
    current: SR.get(ref),
    changes: SR.changes(ref),
    reportSubscribing: (r: RUrl) =>
      patch(r, (c) =>
        c.state === "connected" ? null : { state: "connecting" },
      ),
    reportSeen: (r: RUrl) =>
      patch(r, () => ({
        state: "connected",
        detail: null,
        lastSeenAt: nowSec(),
      })),
    reportUnreachable: (r: RUrl, detail: string | null) =>
      patch(r, () => ({ state: "unreachable", detail, lastErrorAt: nowSec() })),
    reportPublishResult: (res: D.RelayPublishResult) =>
      patch(res.relay, () => {
        const at = nowSec();
        const lastPublish = new RelayPublishOutcome({
          at,
          accepted: res.accepted,
          detail: res.detail,
        });
        return res.accepted
          ? { state: "connected", detail: null, lastSeenAt: at, lastPublish }
          : { lastErrorAt: at, lastPublish };
      }),
  };
});
export class RelayHealth extends Context.Service<
  RelayHealth,
  RelayHealthService
>()("linkstr/RelayHealth") {
  static readonly live: Layer.Layer<RelayHealth> = Layer.effect(
    RelayHealth,
    makeHealth,
  );
}
const wrapObs = (
  inner: NostrTransportService,
  h: RelayHealthService,
): NostrTransportService => ({
  ...inner,
  publish: (rs, ev) =>
    E.tap(inner.publish(rs, ev), (res) =>
      E.sync(() => res.forEach(h.reportPublishResult)),
    ),
  subscribe: (r, fs, onEv, o) =>
    E.suspend(() => {
      h.reportSubscribing(r);
      const onEose = () => (h.reportSeen(r), o?.onEose?.());
      return inner.subscribe(r, fs, (e) => (h.reportSeen(r), onEv(e)), {
        ...o,
        onEose,
      });
    }).pipe(
      E.tap((d) => E.sync(() => h.reportUnreachable(r, d))),
      E.tapError((e) => E.sync(() => h.reportUnreachable(r, e.detail))),
    ),
  fetch: (r, f, o) =>
    inner.fetch(r, f, o).pipe(
      E.tap(() => E.sync(() => h.reportSeen(r))),
      E.tapError((e) => E.sync(() => h.reportUnreachable(r, e.detail))),
    ),
});
export const observeTransport = (transport: NTr) =>
  decorate(transport, RelayHealth, wrapObs);
