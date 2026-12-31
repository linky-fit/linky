import {
  NostrTransport,
  RelayPublishResult,
  RelayUrl,
} from "@linky-fit/linkstr";
import type {
  LinkstrIdentityService,
  NostrTransportService,
} from "@linky-fit/linkstr";
import { Effect, Layer } from "effect";
import type { Event as NostrToolsEvent, Filter } from "nostr-tools";
import type { LinkstrConfig } from "../config";

export { makeIdentity } from "@linky-fit/linkstr/testing";

export const relayA = RelayUrl.make("wss://relay-a.test");
export const relayB = RelayUrl.make("wss://relay-b.test");

/** One-relay config over `transport`; `overrides` win. */
export const configWith = (
  identity: LinkstrIdentityService,
  transport: Layer.Layer<NostrTransport>,
  overrides?: Partial<Omit<LinkstrConfig, "signer" | "secretKey">>,
): LinkstrConfig => ({
  secretKey: identity.secretKey,
  readRelays: [relayA],
  writeRelays: [relayA],
  transport,
  ...overrides,
});

export type PublishedEvent = Parameters<NostrTransportService["publish"]>[1];

export interface FakeSubscription {
  readonly relay: RelayUrl;
  readonly filters: ReadonlyArray<Filter>;
  readonly onEvent: (event: NostrToolsEvent) => void;
  /** Ends the stored events, as the relay's EOSE would. */
  readonly eose: () => void;
}

/**
 * Accepts every publish, records subscriptions until they are interrupted,
 * and serves `stored` to every fetch.
 */
export const fakeTransport = (
  published: Array<PublishedEvent>,
  subscriptions: Array<FakeSubscription>,
  stored: ReadonlyArray<NostrToolsEvent> = [],
  fetchedFilters: Array<Filter> = [],
): NostrTransportService => ({
  publish: (relays, event) =>
    Effect.sync(() => {
      published.push(event);
      return relays.map(
        (relay) =>
          new RelayPublishResult({ relay, accepted: true, detail: null }),
      );
    }),
  subscribe: (relay, filters, onEvent, options) =>
    Effect.suspend(() => {
      const subscription: FakeSubscription = {
        relay,
        filters,
        onEvent,
        eose: () => options?.onEose?.(),
      };
      subscriptions.push(subscription);
      return Effect.never.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            const index = subscriptions.indexOf(subscription);
            if (index >= 0) subscriptions.splice(index, 1);
          }),
        ),
      );
    }),
  fetch: (_relay, filter) =>
    Effect.sync(() => {
      fetchedFilters.push(filter);
      return [...stored];
    }),
});

export const fakeTransportLayer = (
  ...args: Parameters<typeof fakeTransport>
): Layer.Layer<NostrTransport> =>
  Layer.succeed(NostrTransport, fakeTransport(...args));
