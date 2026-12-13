import { Atom } from "effect/reactivity";
import type {
  HandledWrapStore,
  InboxCursorStore,
  NostrSecretKey,
  NostrTransport,
  OutboxStore,
  RelayUrl,
} from "@linky-fit/linkstr";
import type { Layer } from "effect";

export interface LinkstrConfig {
  readonly allowInsecureLocalhost?: boolean;
  readonly secretKey: NostrSecretKey;
  /** Enables NIP-17 peer discovery and sets the inbox for self copies. */
  readonly dmRelays?: ReadonlyArray<RelayUrl> | undefined;
  readonly readRelays: ReadonlyArray<RelayUrl>;
  readonly writeRelays: ReadonlyArray<RelayUrl>;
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
  /** Streams diagnostics through `inspectorEventsAtom` when true. */
  readonly inspector?: boolean;
}

/** Null while logged out; every linkstr action then fails with LinkstrNotConfigured. */
export const linkstrConfigAtom = Atom.make<LinkstrConfig | null>(null);
