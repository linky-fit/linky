import * as L from "@linky-fit/linkstr";
import { Effect, Layer } from "effect";
import type { Event as NostrToolsEvent, Filter } from "nostr-tools";
import type { LinkstrConfig } from "../index";

export { makeIdentity } from "@linky-fit/linkstr/testing";

export const relayA = L.RelayUrl.make("wss://relay-a.test");
export const relayB = L.RelayUrl.make("wss://relay-b.test");
export const configWith = (
  identity: L.LinkstrIdentityService,
  transport: Layer.Layer<L.NostrTransport>,
  overrides?: Partial<LinkstrConfig>,
): LinkstrConfig => ({
  secretKey: identity.secretKey,
  readRelays: [relayA],
  writeRelays: [relayA],
  transport,
  ...overrides,
});
export type PublishedEvent = Parameters<L.NostrTransportService["publish"]>[1];
export interface FakeSubscription {
  readonly relay: L.RelayUrl;
  readonly filters: ReadonlyArray<Filter>;
  readonly onEvent: (event: NostrToolsEvent) => void;
  readonly eose: () => void;
}
export const fakeTransport = (
  published: Array<PublishedEvent>,
  subscriptions: Array<FakeSubscription>,
  stored: ReadonlyArray<NostrToolsEvent> = [],
  fetchedFilters: Array<Filter> = [],
): L.NostrTransportService => ({
  publish: (relays, event) =>
    Effect.sync(() => {
      published.push(event);
      return relays.map(
        (relay) =>
          new L.RelayPublishResult({ relay, accepted: true, detail: null }),
      );
    }),
  subscribe: (relay, filters, onEvent, options) =>
    Effect.suspend(() => {
      const sub: FakeSubscription = {
        relay,
        filters,
        onEvent,
        eose: () => options?.onEose?.(),
      };
      subscriptions.push(sub);
      return Effect.never.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            const idx = subscriptions.indexOf(sub);
            if (idx >= 0) subscriptions.splice(idx, 1);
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
): Layer.Layer<L.NostrTransport> =>
  Layer.succeed(L.NostrTransport, fakeTransport(...args));
