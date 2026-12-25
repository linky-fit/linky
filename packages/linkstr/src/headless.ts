import { Effect, ManagedRuntime } from "effect";
import type { Layer } from "effect";
import { linkstrServices } from "./composition";
import type { LinkstrServices, LinkstrServicesConfig } from "./composition";
import type { HandledWrapStore } from "./inbox/HandledWrapStore";
import type { InboxCursorStore } from "./inbox/InboxCursorStore";
import type { OutboxStore } from "./outbox/OutboxStore";
import type { NostrSecretKey, RelayUrl } from "./domain/primitives";
import { makeNostrTransportSimplePool } from "./services/NostrTransport";
import type { NostrTransport } from "./services/NostrTransport";
import type { WatchCoverageStore } from "./watch/WatchCoverageStore";

export interface LinkstrHeadlessConfig {
  readonly outboxStore?: Layer.Layer<OutboxStore> | undefined;
  readonly inboxCursorStore?: Layer.Layer<InboxCursorStore> | undefined;
  readonly handledWrapStore?: Layer.Layer<HandledWrapStore> | undefined;
  readonly watchCoverageStore?: Layer.Layer<WatchCoverageStore> | undefined;
  readonly secretKey: NostrSecretKey;
  readonly allowInsecureLocalhost?: boolean | undefined;
  /** Enables NIP-17 peer discovery and sets the inbox for self copies. */
  readonly dmRelays?: ReadonlyArray<RelayUrl> | undefined;
  readonly appMessageFallback?: LinkstrServicesConfig["appMessageFallback"];
  readonly readRelays: ReadonlyArray<RelayUrl>;
  /** Read-only consumers (the service worker) omit this. */
  readonly writeRelays?: ReadonlyArray<RelayUrl> | undefined;
  /** Test seam: replaces the real websocket transport when provided. */
  readonly transport?: Layer.Layer<NostrTransport> | undefined;
}

const headlessLayer = (config: LinkstrHeadlessConfig) =>
  linkstrServices({
    secretKey: config.secretKey,
    outboxStore: config.outboxStore,
    inboxCursorStore: config.inboxCursorStore,
    handledWrapStore: config.handledWrapStore,
    watchCoverageStore: config.watchCoverageStore,
    dmRelays: config.dmRelays,
    appMessageFallback: config.appMessageFallback,
    readRelays: config.readRelays,
    writeRelays: config.writeRelays ?? [],
    transport:
      config.transport ??
      makeNostrTransportSimplePool({
        allowInsecureLocalhost: config.allowInsecureLocalhost,
        auth: config.dmRelays
          ? {
              secretKey: config.secretKey,
              relays: [
                ...config.readRelays,
                ...(config.writeRelays ?? []),
                ...config.dmRelays,
              ],
            }
          : undefined,
      }),
  });

/** Share relay connections and peer discovery across operations. Dispose after the last send. */
export const makeLinkstrRuntime = (config: LinkstrHeadlessConfig) =>
  ManagedRuntime.make(headlessLayer(config));

/**
 * Promise-facing one-shot runner for non-React environments (the service
 * worker): builds the services fresh, runs the effect, and tears everything
 * down again — the relay pool is scoped to this single run.
 */
export const runLinkstr = <A, E>(
  config: LinkstrHeadlessConfig,
  effect: Effect.Effect<A, E, LinkstrServices>,
): Promise<A> =>
  Effect.runPromise(Effect.provide(effect, headlessLayer(config)));
