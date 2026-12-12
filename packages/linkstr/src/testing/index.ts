import { Effect, Layer } from "effect";
import {
  generateSecretKey,
  getPublicKey,
  type Event as NostrToolsEvent,
  type Filter,
} from "nostr-tools";
import { expect } from "vitest";
import {
  NostrSecretKey,
  Pubkey,
  RelayPublishResult,
  type RelayUrl,
} from "../domain";
import {
  LINKY_PUSH_MARKER_TAG,
  LINKY_PUSH_MARKER_VALUE,
} from "../internal/delivery";
import {
  firstTagValue,
  SignedPlainEvent,
  SignedWrapEvent,
  type NostrTags,
  type StringStorage,
} from "../internal/plainEvent";
import {
  NostrTransport,
  type LinkstrIdentityService,
  type NostrTransportService,
  type RelayConnection,
  type RelayPool,
  type RelaySubscriptionParams,
} from "../services";

export type { SignedPlainEvent, SignedWrapEvent };
export const eventually = (
  predicate: () => boolean,
  timeout = 2000,
): Effect.Effect<void> =>
  Effect.promise(() =>
    expect.poll(predicate, { interval: 5, timeout }).toBe(true),
  );
export const makeIdentity = (): LinkstrIdentityService => {
  const secretKey = NostrSecretKey.make(generateSecretKey());
  return { pubkey: Pubkey.make(getPublicKey(secretKey)), secretKey };
};
export interface StubStorage extends StringStorage {
  readonly map: Map<string, string>;
}
export const stubStorage = (): StubStorage => {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
};
export interface FakeSubscription {
  readonly filters: Array<Filter>;
  readonly params: RelaySubscriptionParams;
  closed: boolean;
}
export interface FakeRelayOptions {
  readonly rejectFilters?: (filters: ReadonlyArray<Filter>) => string | null;
}
export class FakeRelay {
  readonly subscriptions: Array<FakeSubscription> = [];
  readonly alreadyHaveChecks: Array<string> = [];
  connectAttempts = 0;
  down = false;
  readonly connection: RelayConnection;
  constructor(options?: FakeRelayOptions) {
    this.connection = {
      publish: () => Promise.resolve("stored"),
      subscribe: (filters, params) => {
        const sub: FakeSubscription = { filters, params, closed: false };
        this.subscriptions.push(sub);
        const rej = options?.rejectFilters?.(filters) ?? null;
        if (rej !== null) {
          sub.closed = true;
          params.onclose?.(rej);
        }
        return {
          close: () => {
            sub.closed = true;
          },
        };
      },
    };
  }
  emit(event: NostrToolsEvent): void {
    for (const s of this.subscriptions) {
      if (s.closed) continue;
      if (s.params.alreadyHaveEvent !== undefined) {
        this.alreadyHaveChecks.push(event.id);
        if (s.params.alreadyHaveEvent(event.id)) continue;
      }
      s.params.onevent(event);
    }
  }
  eose(): void {
    for (const s of this.subscriptions) if (!s.closed) s.params.oneose?.();
  }
  closeFromRelay(reason: string): void {
    for (const s of this.subscriptions) {
      if (s.closed) continue;
      s.closed = true;
      s.params.onclose?.(reason);
    }
  }
}
export const poolFor = (fakes: ReadonlyMap<string, FakeRelay>): RelayPool => ({
  ensureRelay: (url) => {
    const r = fakes.get(url);
    if (r === undefined) return Promise.reject(new Error("unknown relay"));
    r.connectAttempts++;
    return r.down
      ? Promise.reject(new Error("connection refused"))
      : Promise.resolve(r.connection);
  },
});
export const recipientOf = (e: { readonly tags: NostrTags }): string | null =>
  firstTagValue(e.tags, "p");
export const hasPushMarker = (w: SignedWrapEvent): boolean =>
  w.tags.some(
    (t) => t[0] === LINKY_PUSH_MARKER_TAG && t[1] === LINKY_PUSH_MARKER_VALUE,
  );
export type AcceptPublish<E> = (event: E, relay: RelayUrl) => boolean;
export type StubTransportOptions = Partial<
  Pick<NostrTransportService, "subscribe" | "fetch">
>;
const recordingTransport = <E extends SignedWrapEvent | SignedPlainEvent>(
  isExpected: (ev: SignedWrapEvent | SignedPlainEvent) => ev is E,
  published: Array<E>,
  accept: AcceptPublish<E>,
  o?: StubTransportOptions,
): NostrTransportService => ({
  publish: (relays, ev) =>
    Effect.sync(() => {
      if (!isExpected(ev))
        throw new Error(`unexpected publish of ${ev.constructor.name}`);
      published.push(ev);
      return relays.map((relay) => {
        const accepted = accept(ev, relay);
        return new RelayPublishResult({
          relay,
          accepted,
          detail: accepted ? null : "blocked",
        });
      });
    }),
  subscribe: o?.subscribe ?? (() => Effect.die("subscribe not under test")),
  fetch: o?.fetch ?? (() => Effect.die("fetch not under test")),
});
export const stubWrapTransportService = (
  published: Array<SignedWrapEvent>,
  accept: AcceptPublish<SignedWrapEvent> = () => true,
  o?: StubTransportOptions,
): NostrTransportService =>
  recordingTransport(
    (e): e is SignedWrapEvent => e instanceof SignedWrapEvent,
    published,
    accept,
    o,
  );
export const stubWrapTransport = (
  published: Array<SignedWrapEvent>,
  accept: AcceptPublish<SignedWrapEvent> = () => true,
  o?: StubTransportOptions,
): Layer.Layer<NostrTransport> =>
  Layer.succeed(NostrTransport, stubWrapTransportService(published, accept, o));
export const stubPlainTransport = (
  published: Array<SignedPlainEvent>,
  accept: AcceptPublish<SignedPlainEvent> = () => true,
  o?: StubTransportOptions,
): Layer.Layer<NostrTransport> =>
  Layer.succeed(
    NostrTransport,
    recordingTransport(
      (e): e is SignedPlainEvent => e instanceof SignedPlainEvent,
      published,
      accept,
      o,
    ),
  );
