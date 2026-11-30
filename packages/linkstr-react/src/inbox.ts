import { Atom } from "effect/reactivity";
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
  ) => WrapInboxHandled | Promise<WrapInboxHandled>;
}

/** Null keeps the inbox closed; the app registers a handler to open it. */
export const wrapInboxHandlerAtom = Atom.make<WrapInboxHandler | null>(null);

interface InboxOpen {
  readonly handler: WrapInboxHandler;
  readonly runtime: Atom.Type<typeof linkstrRuntimeAtom>;
}

const caughtUpOpenAtom = Atom.keepAlive(Atom.make<InboxOpen | null>(null));

/**
 * True once the open inbox has caught up (`WrapInboxFeed.caughtUp`): every
 * read relay finished its backfill walk or was given up, and the handler
 * stored every event delivered so far. False without a handler or runtime,
 * and from every handler or config change until the new open catches up.
 */
export const wrapInboxCaughtUpAtom = Atom.make((get): boolean => {
  const open = get(caughtUpOpenAtom);
  return (
    open !== null &&
    open.handler === get(wrapInboxHandlerAtom) &&
    open.runtime === get(linkstrRuntimeAtom)
  );
});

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
  const open: InboxOpen = { handler, runtime: get(linkstrRuntimeAtom) };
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
            resolve(handler.onEvent(delivered.event, delivered.delivery));
          }).then(
            (handled) =>
              Effect.runFork(
                handled === "for-now" ? delivered.ackForNow : delivered.ack,
              ),
            reportUnconfirmed(delivered),
          );
          return delivered;
        });
      return Stream.mapEffect(feed.events, handle);
    }),
  );
});
