import { Atom } from "effect/reactivity";
import type { AtomRegistry } from "effect/reactivity";
import {
  InboxEventUnconfirmed,
  Inspector,
  WrapInbox,
} from "@linky-fit/linkstr";
import type {
  DeliveredInboxEvent,
  InboxDelivery,
  UnixSeconds,
  WrapInboxEvent,
} from "@linky-fit/linkstr";
import { Effect, Stream } from "effect";
import { linkstrRuntimeAtom } from "./runtime";

/** What `onEvent` stored: void for good, "for-now" until a later open. */
export type WrapInboxHandled = void | "for-now";

export interface WrapInboxHandler {
  /** Backfill start when the configured cursor store holds no cursor yet. */
  readonly since?: UnixSeconds;
  /**
   * Called once per inbox event, in order, without waiting for the previous
   * promise. Return the promise of what the handler stores; the event is
   * acked when it resolves, or acked for now (`ackForNow`) when it resolves
   * to "for-now" because its effect is not stored yet. A rejection or throw
   * leaves it unacked (`InboxEventUnconfirmed`). `delivery` is "live" only
   * for events published after the relay's EOSE — the ones worth
   * interrupting the user for.
   */
  readonly onEvent: (
    event: WrapInboxEvent,
    delivery: InboxDelivery,
    relay?: DeliveredInboxEvent["relay"],
  ) => WrapInboxHandled | Promise<WrapInboxHandled>;
}

/** Null keeps the inbox closed; the app registers a handler to open it. */
export const wrapInboxHandlerAtom = Atom.make<WrapInboxHandler | null>(null);

const caughtUpOpenAtom = Atom.keepAlive(Atom.make<object | null>(null));

/**
 * True once the open inbox has caught up (`WrapInboxFeed.caughtUp`): every
 * read relay finished its backfill walk or was given up, and the handler
 * stored every event delivered so far. False while no open runs, and from
 * every new open (a handler or config change, a remount) until it catches up.
 */
export const wrapInboxCaughtUpAtom = Atom.make(
  (get): boolean => get(caughtUpOpenAtom) !== null,
);

/**
 * How long the inbox may keep the JS thread before it lets timers, input,
 * rendering and storage writes run. effect yields only microtasks where
 * `setImmediate` is one (React Native), and Hermes unwraps a wrap in ~90 ms,
 * so a backfill page would otherwise hold all of them off until it ends.
 */
const YIELD_AFTER_MS = 50;

const nextMacrotask = Effect.callback<void>((resume) => {
  const timer = setTimeout(() => resume(Effect.void), 0);
  return Effect.sync(() => clearTimeout(timer));
});

const endOpen = (registry: AtomRegistry.AtomRegistry, open: object) => {
  // A disposing registry has dropped every node already and throws on writes.
  if (!registry.getNodes().has(caughtUpOpenAtom)) return;
  if (registry.get(caughtUpOpenAtom) === open)
    registry.set(caughtUpOpenAtom, null);
};

/**
 * While mounted (and a handler is registered), runs the single kind-1059
 * subscription, feeds every typed inbox event through the handler and
 * confirms it once the handler has stored it.
 * Unmounting — or a config/handler swap — closes the relay subscriptions.
 * The atom's value is the last handled event, which is useful for debugging.
 */
export const wrapInboxAtom = linkstrRuntimeAtom.atom((get) => {
  const handler = get(wrapInboxHandlerAtom);
  if (handler === null) return Stream.empty;
  const open = {};
  get.addFinalizer(() => endOpen(get.registry, open));
  return Stream.unwrap(
    Effect.gen(function* () {
      const inbox = yield* WrapInbox;
      const inspector = yield* Inspector.orNoop;
      const feed = yield* inbox.open(
        handler.since === undefined ? {} : { since: handler.since },
      );
      yield* Effect.forkScoped(
        Effect.andThen(
          feed.caughtUp,
          Effect.sync(() => get.set(caughtUpOpenAtom, open)),
        ),
      );
      const reportUnconfirmed =
        ({ wrapId, delivery, event }: DeliveredInboxEvent) =>
        (error: unknown) =>
          inspector.emit(
            () =>
              new InboxEventUnconfirmed(
                {
                  wrapId,
                  delivery,
                  eventTag: event._tag,
                  error: error instanceof Error ? error.message : String(error),
                },
                { disableChecks: true },
              ),
          );
      const handle = (delivered: DeliveredInboxEvent) =>
        Effect.sync(() => {
          void new Promise<WrapInboxHandled>((resolve) => {
            resolve(
              handler.onEvent(
                delivered.event,
                delivered.delivery,
                delivered.relay,
              ),
            );
          }).then(
            (handled) =>
              Effect.runFork(
                handled === "for-now" ? delivered.ackForNow : delivered.ack,
              ),
            reportUnconfirmed(delivered),
          );
          return delivered;
        });
      let busySince = performance.now();
      const yieldWhenBusy = Effect.suspend(() =>
        performance.now() - busySince < YIELD_AFTER_MS
          ? Effect.void
          : Effect.andThen(
              nextMacrotask,
              Effect.sync(() => {
                busySince = performance.now();
              }),
            ),
      );
      return Stream.mapEffect(feed.events, (delivered) =>
        Effect.andThen(handle(delivered), Effect.as(yieldWhenBusy, delivered)),
      );
    }),
  );
});
