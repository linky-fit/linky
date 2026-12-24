import { Atom } from "effect/reactivity";
import type {
  HandledWrapStore,
  InboxCursorStore,
  SigningCredentials,
  NostrTransport,
  OutboxStore,
  RelayPolicyService,
  SubscribeWakeups,
  WatchCoverageStore,
} from "@linky-fit/linkstr";
import type { Layer } from "effect";

export type LinkstrConfig = RelayPolicyService &
  SigningCredentials & {
    readonly allowInsecureLocalhost?: boolean;
    /** Test/e2e seam: replaces the real websocket transport when provided. */
    readonly transport?: Layer.Layer<NostrTransport>;
    /**
     * Durable outbox job storage — platform code supplies it (web:
     * `OutboxStore.fromStringStorage(localStorage, ...)`). Defaults to
     * non-durable in-memory storage.
     */
    readonly outboxStore?: Layer.Layer<OutboxStore>;
    /**
     * Durable wrap-inbox cursor storage — platform code supplies it (web:
     * `InboxCursorStore.fromStringStorage(localStorage, ...)`). Defaults to
     * non-durable in-memory storage.
     */
    readonly inboxCursorStore?: Layer.Layer<InboxCursorStore>;
    /**
     * Wraps this device handled for good, skipped before decrypting. Without
     * it every backfill unwraps its whole window again.
     */
    readonly handledWrapStore?: Layer.Layer<HandledWrapStore>;
    /**
     * What each relay already replayed to the profile and listings watches.
     * Without it their first subscription of every runtime reads everything
     * again.
     */
    readonly watchCoverageStore?: Layer.Layer<WatchCoverageStore>;
    /** Reports a network change or a return to the foreground, so dead relay connections are replaced at once. */
    readonly subscribeWakeups?: SubscribeWakeups;
    /** Streams diagnostics through `inspectorEventsAtom` when true. */
    readonly inspector?: boolean;
  };

/** Null while logged out; every linkstr action then fails with LinkstrNotConfigured. */
export const linkstrConfigAtom = Atom.make<LinkstrConfig | null>(null);
