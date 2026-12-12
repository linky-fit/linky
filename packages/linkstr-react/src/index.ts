import { RegistryContext, useAtomMount, useAtomSet } from "@effect/atom-react";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import * as L from "@linky-fit/linkstr";
import {
  Effect,
  Exit,
  Schema,
  Stream,
  Layer,
  type Context,
  type Fiber,
  type Scope,
} from "effect";
import { useContext, useEffect, useMemo, useRef } from "react";

export * from "@effect/atom-react/Hooks";
export * from "@effect/atom-react/ReactHydration";
export * from "@effect/atom-react/RegistryContext";
export * as ScopedAtom from "@effect/atom-react/ScopedAtom";
export * from "effect/reactivity";

// --- Runtime & Config ---
export class LinkstrNotConfigured extends Schema.TaggedError<LinkstrNotConfigured>()(
  "LinkstrNotConfigured",
  {},
) {}
export interface LinkstrConfig {
  readonly allowInsecureLocalhost?: boolean;
  readonly secretKey: L.NostrSecretKey;
  readonly readRelays: ReadonlyArray<L.RelayUrl>;
  readonly writeRelays: ReadonlyArray<L.RelayUrl>;
  readonly transport?: Layer.Layer<L.NostrTransport>;
  readonly outboxStore?: Layer.Layer<L.OutboxStore>;
  readonly inboxCursorStore?: Layer.Layer<L.InboxCursorStore>;
  readonly handledWrapStore?: Layer.Layer<L.HandledWrapStore>;
  readonly inspector?: boolean;
}
export const linkstrConfigAtom = Atom.make<LinkstrConfig | null>(null);
// `Layer.fresh` prevents Atom.runtime's registry memo map from reusing services across config swaps.
export const linkstrRuntimeAtom = Atom.runtime((get) => {
  const c = get(linkstrConfigAtom);
  return Layer.unwrap(
    c === null
      ? Effect.fail(new LinkstrNotConfigured())
      : Effect.succeed(
          Layer.fresh(
            L.linkstrServices({
              secretKey: c.secretKey,
              readRelays: c.readRelays,
              writeRelays: c.writeRelays,
              transport: L.inspectTransport(
                L.observeTransport(
                  c.transport ??
                    L.makeNostrTransportSimplePool({
                      allowInsecureLocalhost: c.allowInsecureLocalhost,
                    }),
                ),
              ),
              outboxStore: c.outboxStore,
              inboxCursorStore: c.inboxCursorStore,
              handledWrapStore: c.handledWrapStore,
            }).pipe(
              Layer.provideMerge(
                c.inspector === true ? L.Inspector.live : L.Inspector.disabled,
              ),
              Layer.provideMerge(L.RelayHealth.live),
            ),
          ),
        ),
  );
});
type LinkstrServices =
  typeof linkstrRuntimeAtom extends Atom.AtomRuntime<infer R, unknown>
    ? R
    : never;

// --- Commands ---
export type LinkstrRun = <A, E>(
  effect: Effect.Effect<A, E, LinkstrServices>,
) => Promise<Exit.Exit<A, E | LinkstrNotConfigured>>;
export interface EnqueueOutboxInput {
  readonly op: L.OutboxOperation;
  readonly ref: L.OutboxRef;
}
export interface FetchWrapEventParams {
  readonly wrapId: L.WrapId;
  readonly extraRelays?: ReadonlyArray<L.RelayUrl>;
}
const makeCommands = (run: LinkstrRun) => {
  const on = <I extends LinkstrServices, S, A, E>(
    tag: Context.Service<I, S>,
    fn: (s: S) => Effect.Effect<A, E>,
  ) => run(Effect.flatMap(tag, fn));
  return {
    run,
    enqueueOutbox: ({ op, ref }: EnqueueOutboxInput) =>
      on(L.Outbox, (s) => s.enqueue(op, ref)),
    sendPaymentNotice: (d: L.PaymentNoticeDraft) =>
      on(L.PaymentNotices, (s) => s.send(d)),
    sendSeenReceipt: (d: L.SeenReceiptDraft) =>
      on(L.SeenReceipts, (s) => s.send(d)),
    sendLatestSeenReceipt: (fn: () => L.SeenReceiptDraft | null) =>
      on(L.SeenReceipts, (s) => s.sendLatest(fn)),
    sendBankOffer: (d: L.BankOfferDraft) => on(L.BankOffers, (s) => s.send(d)),
    sendAppMessage: (d: L.AppMessageDraft) =>
      on(L.AppMessages, (s) => s.send(d)),
    retractReaction: (d: L.RetractionDraft) =>
      on(L.Reactions, (s) => s.retract(d)),
    publishProfile: (m: L.ProfileMetadata) =>
      on(L.Profiles, (s) => s.publishProfile(m)),
    publishStatus: (d: L.StatusDraft) =>
      on(L.Profiles, (s) => s.publishStatus(d)),
    republishOwnProfile: () => on(L.Profiles, (s) => s.republishOwnProfile()),
    fetchProfile: (pk: L.Pubkey, o?: L.FetchProfileOptions) =>
      on(L.Profiles, (s) => s.fetchProfile(pk, o)),
    fetchProfiles: (pks: ReadonlyArray<L.Pubkey>) =>
      on(L.Profiles, (s) => s.fetchProfiles(pks)),
    discoverActiveProfiles: (o?: L.DiscoverActiveProfilesOptions) =>
      on(L.Profiles, (s) => s.discoverActiveProfiles(o)),
    searchProfiles: (p: {
      readonly query: string;
      readonly options?: L.SearchProfilesOptions;
    }) => on(L.Profiles, (s) => s.searchProfiles(p.query, p.options)),
    publishRelayLists: (d: L.RelayListsDraft) =>
      on(L.RelayLists, (s) => s.publishRelayLists(d)),
    fetchOwnRelayLists: () => on(L.RelayLists, (s) => s.fetchOwnRelayLists()),
    publishMuteList: (
      pks: ReadonlyArray<L.Pubkey>,
      o?: L.PublishMuteListOptions,
    ) => on(L.MuteList, (s) => s.publishMuteList(pks, o)),
    fetchOwnMuteList: () => on(L.MuteList, (s) => s.fetchOwnMuteList()),
    fetchWrapEvent: ({ wrapId, extraRelays }: FetchWrapEventParams) =>
      on(L.WrapInbox, (s) =>
        s.fetchWrapEvent(
          wrapId,
          extraRelays === undefined ? undefined : { extraRelays },
        ),
      ),
    nostrConnectLogin: (r: L.NostrConnectRequest) =>
      on(L.NostrConnect, (s) => s.login(r)),
    publishListings: (d: L.ListingsDraft) =>
      on(L.Listings, (s) => s.publish(d)),
    publishAppData: (d: L.AppDataDraft) => on(L.AppData, (s) => s.publish(d)),
    fetchAppData: (q: L.AppDataQuery) => on(L.AppData, (s) => s.fetch(q)),
  };
};
export type LinkstrCommands = ReturnType<typeof makeCommands>;
type RunOnRuntime = <A, E>(
  effect: Effect.Effect<A, E, LinkstrServices>,
) => Promise<Exit.Exit<A, E>>;
const linkstrRunAtom = Atom.keepAlive(
  Atom.readable((get) =>
    AsyncResult.map(get(linkstrRuntimeAtom), (ctx) => {
      const running = new Set<Fiber.Fiber<unknown, unknown>>();
      let closed = false;
      get.addFinalizer(() => {
        closed = true;
        for (const f of running) f.interruptUnsafe();
      });
      const run: RunOnRuntime = (eff) =>
        new Promise((resolve) => {
          if (closed) return resolve(Exit.interrupt());
          const fiber = Effect.runForkWith(ctx)(eff);
          running.add(fiber);
          fiber.addObserver((exit) => {
            running.delete(fiber);
            resolve(exit);
          });
        });
      return run;
    }),
  ),
);
export const linkstrCommands = (
  registry: AtomRegistry.AtomRegistry,
): LinkstrCommands =>
  makeCommands(<A, E>(eff: Effect.Effect<A, E, LinkstrServices>) => {
    const runOn = (
      r: Exit.Exit<RunOnRuntime, LinkstrNotConfigured>,
    ): Promise<Exit.Exit<A, E | LinkstrNotConfigured>> =>
      Exit.isSuccess(r)
        ? r.value(eff)
        : Promise.resolve(Exit.failCause(r.cause));
    const cur = registry.get(linkstrRunAtom);
    if (cur.waiting || AsyncResult.isInitial(cur))
      return Effect.runPromiseExit(
        AtomRegistry.getResult(registry, linkstrRunAtom, {
          suspendOnWaiting: true,
        }),
      ).then(runOn);
    return runOn(
      AsyncResult.isSuccess(cur)
        ? Exit.succeed(cur.value)
        : Exit.failCause(cur.cause),
    );
  });
export const useLinkstrCommands = (): LinkstrCommands => {
  const registry = useContext(RegistryContext);
  return useMemo(() => linkstrCommands(registry), [registry]);
};

// --- Streams & Atoms ---
export type WrapInboxHandled = void | "for-now";
export interface WrapInboxHandler {
  readonly since?: L.UnixSeconds;
  readonly onEvent: (
    event: L.WrapInboxEvent,
    delivery: L.InboxDelivery,
  ) => WrapInboxHandled | Promise<WrapInboxHandled>;
}
export const wrapInboxHandlerAtom = Atom.make<WrapInboxHandler | null>(null);
const caughtUpOpenAtom = Atom.keepAlive(Atom.make<object | null>(null));
export const wrapInboxCaughtUpAtom = Atom.make(
  (get): boolean => get(caughtUpOpenAtom) !== null,
);
const nextMacrotask = Effect.callback<void>((resume) => {
  const t = setTimeout(() => resume(Effect.void), 0);
  return Effect.sync(() => clearTimeout(t));
});
export const wrapInboxAtom = linkstrRuntimeAtom.atom((get) => {
  const handler = get(wrapInboxHandlerAtom);
  if (handler === null) return Stream.empty;
  const open = {};
  get.addFinalizer(() => {
    if (
      get.registry.getNodes().has(caughtUpOpenAtom) &&
      get.registry.get(caughtUpOpenAtom) === open
    )
      get.registry.set(caughtUpOpenAtom, null);
  });
  return Stream.unwrap(
    Effect.gen(function* () {
      const [inbox, ins] = [yield* L.WrapInbox, yield* L.Inspector.orNoop];
      const feed = yield* inbox.open(
        handler.since === undefined ? {} : { since: handler.since },
      );
      yield* Effect.forkScoped(
        Effect.andThen(
          feed.caughtUp,
          Effect.sync(() => get.set(caughtUpOpenAtom, open)),
        ),
      );
      let busy = performance.now();
      const yieldWhenBusy = Effect.suspend(() =>
        performance.now() - busy < 50
          ? Effect.void
          : Effect.andThen(
              nextMacrotask,
              Effect.sync(() => {
                busy = performance.now();
              }),
            ),
      );
      return Stream.mapEffect(feed.events, (d) =>
        Effect.sync(() => {
          void new Promise<WrapInboxHandled>((res) =>
            res(handler.onEvent(d.event, d.delivery)),
          ).then(
            (h) => Effect.runFork(h === "for-now" ? d.ackForNow : d.ack),
            (err) =>
              ins.emit(
                () =>
                  new L.InboxEventUnconfirmed(
                    {
                      wrapId: d.wrapId,
                      delivery: d.delivery,
                      eventTag: d.event._tag,
                      error: err instanceof Error ? err.message : String(err),
                    },
                    { disableChecks: true },
                  ),
              ),
          );
        }).pipe(Effect.andThen(yieldWhenBusy), Effect.as(d)),
      );
    }),
  );
});
const tapWatch = <H, A, E, R extends LinkstrServices>(
  handlerAtom: Atom.Atom<H | null>,
  open: (
    h: H,
    get: Atom.AtomContext,
  ) => Effect.Effect<Stream.Stream<A>, E, R | Scope.Scope> | null,
  onItem: (h: H, item: A) => void,
) =>
  linkstrRuntimeAtom.atom((get) => {
    const h = get(handlerAtom);
    const eff = h === null ? null : open(h, get);
    return eff === null
      ? Stream.empty
      : Stream.unwrap(
          Effect.map(eff, (s) =>
            Stream.tap(s, (item) => Effect.sync(() => onItem(h!, item))),
          ),
        );
  });
export interface InspectorHandler {
  readonly onEvent: (event: L.InspectorEvent) => void;
}
export const inspectorHandlerAtom = Atom.make<InspectorHandler | null>(null);
export const inspectorEventsAtom = tapWatch(
  inspectorHandlerAtom,
  () => Effect.map(L.Inspector, (i) => i.events),
  (h, e) => h.onEvent(e),
);
export const watchedListingsAtom = Atom.make<ReadonlyArray<L.Pubkey>>([]);
export interface ListingsWatchHandler {
  readonly onEvent: (event: L.ListingsUpdated) => void;
  readonly knownUpdatedAt?: (pubkey: L.Pubkey) => number | undefined;
}
export const listingsWatchHandlerAtom = Atom.make<ListingsWatchHandler | null>(
  null,
);
export const listingsWatchAtom = tapWatch(
  listingsWatchHandlerAtom,
  (h, get) => {
    const pks = get(watchedListingsAtom);
    return pks.length === 0
      ? null
      : Effect.flatMap(L.Listings, (l) =>
          l.watch(
            pks,
            h.knownUpdatedAt ? { knownUpdatedAt: h.knownUpdatedAt } : undefined,
          ),
        );
  },
  (h, e) => h.onEvent(e),
);
export interface MuteListWatchHandler {
  readonly onList: (list: L.FetchedMuteList) => void;
}
export const muteListWatchHandlerAtom = Atom.make<MuteListWatchHandler | null>(
  null,
);
export const muteListWatchAtom = tapWatch(
  muteListWatchHandlerAtom,
  () => Effect.flatMap(L.MuteList, (m) => m.watchOwnMuteList()),
  (h, list) => h.onList(list),
);
export interface OutboxResultsHandler {
  readonly onResult: (result: L.OutboxResult) => Promise<void>;
}
export const outboxResultsHandlerAtom = Atom.make<OutboxResultsHandler | null>(
  null,
);
export const outboxResultsAtom = linkstrRuntimeAtom.atom((get) => {
  const handler = get(outboxResultsHandlerAtom);
  if (handler === null) return Stream.empty;
  return Stream.unwrap(
    Effect.map(L.Outbox, (ob) =>
      Stream.mapEffect(ob.results, (r) =>
        Effect.tryPromise(() => handler.onResult(r)).pipe(
          Effect.andThen(ob.ack(r.jobId)),
          Effect.catch(() => Effect.void),
          Effect.as(r),
        ),
      ),
    ),
  );
});
export const useOutboxResults = (
  handler: (result: L.OutboxResult) => Promise<void>,
): void => {
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  const setHandler = useAtomSet(outboxResultsHandlerAtom);
  useAtomMount(outboxResultsAtom);
  useEffect(() => {
    setHandler({ onResult: (r) => latest.current(r) });
    return () => setHandler(null);
  }, [setHandler]);
};
export const watchedProfilesAtom = Atom.make<ReadonlyArray<L.Pubkey>>([]);
export interface ProfileWatchHandler {
  readonly onEvent: (event: L.ProfileWatchEvent) => void;
  readonly knownUpdatedAt?: (
    pubkey: L.Pubkey,
    kind: number,
  ) => number | undefined;
}
export const profileWatchHandlerAtom = Atom.make<ProfileWatchHandler | null>(
  null,
);
export const profileWatchAtom = tapWatch(
  profileWatchHandlerAtom,
  (h, get) => {
    const pks = get(watchedProfilesAtom);
    return pks.length === 0
      ? null
      : Effect.flatMap(L.ProfileWatch, (pw) =>
          pw.watch(
            pks,
            h.knownUpdatedAt ? { knownUpdatedAt: h.knownUpdatedAt } : undefined,
          ),
        );
  },
  (h, e) => h.onEvent(e),
);
export const relayHealthAtom = linkstrRuntimeAtom.atom(() =>
  Stream.unwrap(
    Effect.map(
      L.RelayHealth,
      (h): Stream.Stream<ReadonlyMap<string, L.RelayHealthState>> => h.changes,
    ),
  ),
);
