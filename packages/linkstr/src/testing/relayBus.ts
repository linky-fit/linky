import { Effect, Fiber } from "effect";
import { matchFilter } from "nostr-tools";
import type { Event as NostrToolsEvent, Filter } from "nostr-tools";
import { AbstractSimplePool } from "nostr-tools/abstract-pool";
import { RelayUrl } from "../domain/primitives";
import { SignedPlainEvent } from "../internal/nostrEvent";
import { RelayPublishResult } from "../services/NostrTransport";
import type { NostrTransportService } from "../services/NostrTransport";

/** One relay both sides share: a publish reaches every open matching subscription. */
export const relayBus = (): NostrTransportService => {
  const listeners = new Set<{
    filters: ReadonlyArray<Filter>;
    onEvent: (event: NostrToolsEvent) => void;
  }>();
  return {
    publish: (relays, event) =>
      Effect.sync(() => {
        for (const listener of [...listeners]) {
          if (listener.filters.some((filter) => matchFilter(filter, event))) {
            listener.onEvent(event);
          }
        }
        return relays.map(
          (url) =>
            new RelayPublishResult({
              relay: url,
              accepted: true,
              detail: null,
            }),
        );
      }),
    subscribe: (_relay, filters, onEvent, options) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const listener = { filters, onEvent };
          listeners.add(listener);
          options?.onEose?.();
          return listener;
        }),
        (listener) => Effect.sync(() => listeners.delete(listener)),
      ).pipe(Effect.andThen(Effect.never), Effect.scoped),
    fetch: () => Effect.succeed([]),
  };
};

const ANY_RELAY = RelayUrl.make("wss://relay.test");

/** Lets nostr-tools' own NIP-46 client talk over a `relayBus`. */
export class RelayBusPool extends AbstractSimplePool {
  private readonly bus: NostrTransportService;
  constructor(bus: NostrTransportService) {
    super({ verifyEvent: () => true, maxWaitForConnection: 0 });
    this.bus = bus;
  }
  override subscribe(
    _relays: Array<string>,
    filter: Filter,
    params: { onevent?: (event: NostrToolsEvent) => void },
  ) {
    const fiber = Effect.runFork(
      this.bus.subscribe(ANY_RELAY, [filter], (event) =>
        params.onevent?.(event),
      ),
    );
    return { close: () => void Effect.runFork(Fiber.interrupt(fiber)) };
  }
  override publish(_relays: Array<string>, event: NostrToolsEvent) {
    return [
      Effect.runPromise(
        this.bus.publish([ANY_RELAY], new SignedPlainEvent(Object(event))),
      ).then(() => "ok"),
    ];
  }
}
