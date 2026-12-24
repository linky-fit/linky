import { Context, Duration, Effect, Layer, Schema } from "effect";
import {
  finalizeEvent,
  type EventTemplate,
  type VerifiedEvent,
} from "nostr-tools";
import type { SigningCredentials } from "./LinkstrIdentity";
import { signExternal } from "../internal/externalSigner";
import { AbstractSimplePool } from "nostr-tools/abstract-pool";
import type { Event as NostrToolsEvent, Filter } from "nostr-tools";
import { RelayUrl } from "../domain/primitives";
import { acquireRelayPool } from "../internal/relayPoolLifetime";
import { makeRelaySockets } from "../internal/relaySocket";
import { acquireWoken, type SubscribeWakeups } from "../internal/wakeups";
import type { SignedPlainEvent, SignedWrapEvent } from "../internal/nostrEvent";

export class RelayPublishResult extends Schema.Class<RelayPublishResult>(
  "RelayPublishResult",
)({
  relay: RelayUrl,
  accepted: Schema.Boolean,
  acceptedInMs: Schema.optional(Schema.Int),
  detail: Schema.NullOr(Schema.String),
}) {}

export class RelayUnreachable extends Schema.TaggedError<RelayUnreachable>()(
  "RelayUnreachable",
  {
    relay: RelayUrl,
    detail: Schema.NullOr(Schema.String),
  },
) {}

/**
 * Publishing never fails as an Effect: it reports a per-relay outcome and the
 * caller derives delivery semantics. Retry policy deliberately does not live
 * here — it belongs to the outbox.
 *
 * Subscribing runs one live subscription on one relay, one REQ with every
 * filter, since relays cap the subscriptions a connection may hold open: raw
 * events flow through
 * `onEvent` until the relay ends the subscription, which resolves the effect
 * with the close reason. Interruption closes the subscription. Resubscribe and
 * backfill policy live in the inbox machine, not here.
 *
 * Fetching is the one-shot variant: collect stored events from one relay until
 * EOSE, then close. A relay that sends events but no EOSE before the timeout
 * yields what arrived; one that sends neither, or closes the subscription
 * first, fails with `RelayUnreachable`, so an empty result means the relay
 * really holds nothing.
 *
 * Relays under load drop a REQ without sending EOSE or CLOSED, so subscribing
 * and fetching send a REQ still without EOSE halfway to the EOSE timeout once
 * more, on a fresh subscription, and keep whichever answers first. A relay
 * that cannot be reached is not asked again.
 */
export interface RequestOptions {
  /** Invoked when the relay left the REQ unanswered and it is sent again. */
  readonly onRequestResent?: () => void;
}

export interface SubscribeOptions extends RequestOptions {
  readonly alreadyHaveEvent?: (id: string) => boolean;
  /**
   * Invoked when the relay signals end-of-stored-events for the subscription.
   * The pool transport fires it at the EOSE timeout when the relay never
   * sends one, so with the pool transport this always fires.
   */
  readonly onEose?: () => void;
  /**
   * Invoked once the relay itself sent EOSE, so it has delivered every stored
   * event. Unlike `onEose` it can come long after the EOSE timeout, on a slow
   * connection, or never.
   */
  readonly onReplayed?: () => void;
}

/**
 * Events from `subscribe` and `fetch` of the default transport
 * (`makeNostrTransportSimplePool`) are unverified: their id and signature are
 * not checked. linkstr's services verify each event they use; a direct caller
 * must verify too, e.g. with nostr-tools' `verifyEvent`.
 */
export interface NostrTransportService {
  readonly publish: (
    relays: ReadonlyArray<RelayUrl>,
    event: SignedWrapEvent | SignedPlainEvent,
  ) => Effect.Effect<ReadonlyArray<RelayPublishResult>>;
  readonly subscribe: (
    relay: RelayUrl,
    filters: ReadonlyArray<Filter>,
    onEvent: (event: NostrToolsEvent) => void,
    options?: SubscribeOptions,
  ) => Effect.Effect<string, RelayUnreachable>;
  readonly fetch: (
    relay: RelayUrl,
    filter: Filter,
    options?: RequestOptions,
  ) => Effect.Effect<ReadonlyArray<NostrToolsEvent>, RelayUnreachable>;
  /** Opens connections to `relays`; true once one of them is connected, false when none could be. */
  readonly connect?: (
    relays: ReadonlyArray<RelayUrl>,
  ) => Effect.Effect<boolean>;
  /** Completes while the app was just woken, so waiting retries run at once; never for a transport without wakeups. */
  readonly woken?: Effect.Effect<void>;
}

export class NostrTransport extends Context.Service<
  NostrTransport,
  NostrTransportService
>()("linkstr/NostrTransport") {}

export interface RelaySubscriptionParams {
  readonly onevent: (event: NostrToolsEvent) => void;
  readonly alreadyHaveEvent?: (id: string) => boolean;
  readonly oneose?: () => void;
  readonly onclose?: (reason: string) => void;
  /** After it, nostr-tools fires `oneose` itself although the relay sent none. */
  readonly eoseTimeout?: number;
}

export interface RelaySubscriptionHandle {
  readonly close: (reason?: string) => void;
}

type RelayAuth = SigningCredentials & {
  readonly relays: readonly RelayUrl[];
};

export interface RelayConnection {
  readonly close?: () => void;
  readonly auth?: (
    sign: (template: EventTemplate) => Promise<VerifiedEvent>,
  ) => Promise<string>;
  readonly publish: (event: NostrToolsEvent) => Promise<string>;
  readonly subscribe: (
    filters: Array<Filter>,
    params: RelaySubscriptionParams,
  ) => RelaySubscriptionHandle;
}

/** The slice of a nostr-tools pool the transport needs; fakeable in tests. */
export interface RelayPool {
  readonly ensureRelay: (
    url: string,
    params?: { connectionTimeout?: number },
  ) => Promise<RelayConnection>;
}

const CONNECTION_TIMEOUT_MS = 6_000;
const DEFAULT_PUBLISH_TIMEOUT = Duration.seconds(10);
const DEFAULT_EOSE_TIMEOUT = Duration.seconds(5);
/** nostr-tools reports an EOSE by itself after a timeout; a relay's own counts until then. */
const FAKED_EOSE_AFTER_MS = 10 * 60_000;

interface StoredEventsRequest {
  readonly onevent: (event: NostrToolsEvent) => void;
  readonly alreadyHaveEvent: ((id: string) => boolean) | undefined;
  /** The first EOSE, from whichever REQ sent it. */
  readonly oneose: () => void;
  /** No REQ answered with EOSE within the EOSE timeout. */
  readonly ondeadline: () => void;
  /** The relay sent EOSE itself, before or after the EOSE timeout. */
  readonly onreplayed: (() => void) | undefined;
  readonly onclose: (reason: string) => void;
  readonly onresent: (() => void) | undefined;
}

interface SentRequest {
  open: boolean;
  handle: RelaySubscriptionHandle | null;
}

/**
 * Sends `filters` as one REQ and, when no EOSE arrived halfway to the timeout,
 * once more on a fresh subscription; until the replay ends, an event both
 * deliver arrives once. The first EOSE closes the other REQ, and so does the
 * deadline, which keeps the newer one. A CLOSED on either ends both.
 */
const requestStoredEvents = (
  connection: RelayConnection,
  filters: ReadonlyArray<Filter>,
  eoseTimeoutMs: number,
  params: StoredEventsRequest,
): RelaySubscriptionHandle => {
  const sent: Array<SentRequest> = [];
  const delivered = new Set<string>();
  let replaying = true;
  const close = (request: SentRequest) => {
    if (!request.open) return;
    request.open = false;
    request.handle?.close();
  };
  const endReplay = (keep: SentRequest | null) => {
    replaying = false;
    clearTimeout(timer);
    delivered.clear();
    for (const request of sent) if (request !== keep) close(request);
  };
  const send = () => {
    const request: SentRequest = { open: true, handle: null };
    const sentAt = performance.now();
    sent.push(request);
    request.handle = connection.subscribe([...filters], {
      onevent: (event) => {
        if (!request.open) return;
        if (replaying) {
          if (delivered.has(event.id)) return;
          delivered.add(event.id);
        }
        params.onevent(event);
      },
      ...(params.alreadyHaveEvent === undefined
        ? {}
        : { alreadyHaveEvent: params.alreadyHaveEvent }),
      oneose: () => {
        if (!request.open) return;
        if (replaying) {
          endReplay(request);
          params.oneose();
        }
        if (performance.now() - sentAt < FAKED_EOSE_AFTER_MS)
          params.onreplayed?.();
      },
      onclose: (reason) => {
        if (!request.open) return;
        request.open = false;
        endReplay(null);
        params.onclose(reason);
      },
      eoseTimeout: FAKED_EOSE_AFTER_MS,
    });
  };
  let timer = setTimeout(() => {
    params.onresent?.();
    send();
    if (!replaying) return;
    timer = setTimeout(() => {
      endReplay(sent.at(-1) ?? null);
      params.ondeadline();
    }, eoseTimeoutMs / 2);
  }, eoseTimeoutMs / 2);
  send();
  return { close: () => endReplay(null) };
};

/**
 * `SimplePool.publish` resolves — not rejects — with a "connection failure: …"
 * string for unreachable relays, so it cannot distinguish acceptance from
 * failure. Going through `ensureRelay().publish()` keeps the pool's connection
 * reuse while only an actual relay OK resolves the promise.
 */
export const makeRelayPoolTransport = (
  pool: RelayPool,
  options?: {
    allowInsecureLocalhost?: boolean | undefined;
    auth?: RelayAuth | undefined;
    publishTimeout?: Duration.Duration;
    eoseTimeout?: Duration.Duration;
  },
): NostrTransportService => {
  const publishTimeout = options?.publishTimeout ?? DEFAULT_PUBLISH_TIMEOUT;
  const eoseTimeoutMs = Duration.toMillis(
    options?.eoseTimeout ?? DEFAULT_EOSE_TIMEOUT,
  );

  const ensureRelay = (relay: RelayUrl): Promise<RelayConnection> => {
    if (
      !Schema.is(RelayUrl)(relay) ||
      (new URL(relay).protocol !== "wss:" &&
        options?.allowInsecureLocalhost !== true)
    ) {
      return Promise.reject(
        new Error("Relay requires WSS; loopback WS needs explicit opt-in"),
      );
    }
    return pool.ensureRelay(relay, {
      connectionTimeout: CONNECTION_TIMEOUT_MS,
    });
  };

  const authenticating = new Map<RelayUrl, Promise<string>>();
  const authenticate = async (relay: RelayUrl, reason: unknown) => {
    const auth = options?.auth;
    if (
      !auth?.relays.includes(relay) ||
      !/^(Error: )?auth-required:/.test(String(reason))
    )
      return false;
    const connection = await ensureRelay(relay);
    if (!connection.auth) return false;
    if (!auth.signer) {
      await connection.auth(async (template) =>
        finalizeEvent(template, auth.secretKey),
      );
      return true;
    }

    // nostr-tools caches a never-settling auth promise if its signer rejects.
    let pending = authenticating.get(relay);
    if (!pending) {
      const signer = auth.signer;
      const challenge = connection.auth.bind(connection);
      pending = new Promise<string>((resolve, reject) => {
        challenge(async (template) => {
          try {
            return await signExternal(signer, template);
          } catch {
            const error = new Error("Relay authentication refused");
            reject(error);
            connection.close?.();
            throw error;
          }
        }).then(resolve, reject);
      }).finally(() => authenticating.delete(relay));
      authenticating.set(relay, pending);
    }
    await pending;
    return true;
  };

  const publish = async (
    connection: RelayConnection,
    event: NostrToolsEvent,
  ) => {
    const start = performance.now();
    const detail = await connection.publish(event);
    return { detail, acceptedInMs: Math.round(performance.now() - start) };
  };

  /**
   * A nostr-tools relay keys a pending publish by event id, so publishing an
   * event again before its OK arrives orphans the first promise, which then
   * never settles. Callers that publish the same event twice (a retry, two
   * screens) share the one in flight instead.
   */
  const inFlight = new Map<string, ReturnType<typeof publish>>();
  const sendOnce = (
    relay: RelayUrl,
    event: SignedWrapEvent | SignedPlainEvent,
  ) => {
    const key = `${relay} ${event.id}`;
    const pending = inFlight.get(key);
    if (pending !== undefined) return pending;
    const sent = ensureRelay(relay)
      .then((connection) =>
        publish(connection, event).catch(async (error: unknown) => {
          if (await authenticate(relay, error))
            return publish(connection, event);
          throw error;
        }),
      )
      .finally(() => inFlight.delete(key));
    inFlight.set(key, sent);
    return sent;
  };

  const publishToRelay = (
    relay: RelayUrl,
    event: SignedWrapEvent | SignedPlainEvent,
  ): Effect.Effect<RelayPublishResult> =>
    Effect.tryPromise({
      try: () => sendOnce(relay, event),
      catch: (reason) => String(reason),
    }).pipe(
      Effect.timeoutOrElse({
        duration: publishTimeout,
        orElse: () => Effect.fail("publish timed out"),
      }),
      Effect.match({
        onSuccess: ({ detail, acceptedInMs }) =>
          new RelayPublishResult({
            acceptedInMs,
            relay,
            accepted: true,
            detail: detail || null,
          }),
        onFailure: (detail) =>
          new RelayPublishResult({ relay, accepted: false, detail }),
      }),
    );

  const subscribeToRelay = (
    relay: RelayUrl,
    filters: ReadonlyArray<Filter>,
    onEvent: (event: NostrToolsEvent) => void,
    options?: SubscribeOptions,
  ): Effect.Effect<string, RelayUnreachable> =>
    Effect.callback<string, RelayUnreachable>((resume) => {
      let handle: RelaySubscriptionHandle | null = null;
      let interrupted = false;
      const onEose = () => options?.onEose?.();
      ensureRelay(relay).then(
        (connection) => {
          if (interrupted) return;
          handle = requestStoredEvents(connection, filters, eoseTimeoutMs, {
            onevent: onEvent,
            alreadyHaveEvent: options?.alreadyHaveEvent,
            oneose: onEose,
            ondeadline: onEose,
            onreplayed: options?.onReplayed,
            onclose: (reason) => resume(Effect.succeed(reason)),
            onresent: options?.onRequestResent,
          });
        },
        (reason) =>
          resume(
            Effect.fail(
              new RelayUnreachable({ relay, detail: String(reason) }),
            ),
          ),
      );
      return Effect.sync(() => {
        interrupted = true;
        handle?.close();
      });
    });

  const fetchFromRelay = (
    relay: RelayUrl,
    filter: Filter,
    options?: RequestOptions,
  ): Effect.Effect<ReadonlyArray<NostrToolsEvent>, RelayUnreachable> =>
    Effect.callback<ReadonlyArray<NostrToolsEvent>, RelayUnreachable>(
      (resume) => {
        const events: Array<NostrToolsEvent> = [];
        let handle: RelaySubscriptionHandle | null = null;
        let done = false;
        const settle = (unanswered: string | null) => {
          if (done) return;
          done = true;
          handle?.close();
          resume(
            unanswered !== null && events.length === 0
              ? Effect.fail(new RelayUnreachable({ relay, detail: unanswered }))
              : Effect.succeed(events),
          );
        };
        ensureRelay(relay).then(
          (connection) => {
            if (done) return;
            handle = requestStoredEvents(connection, [filter], eoseTimeoutMs, {
              onevent: (event) => {
                events.push(event);
              },
              alreadyHaveEvent: undefined,
              oneose: () => settle(null),
              ondeadline: () => settle(`no EOSE within ${eoseTimeoutMs} ms`),
              onreplayed: undefined,
              onclose: (reason) => settle(`closed before EOSE: ${reason}`),
              onresent: options?.onRequestResent,
            });
          },
          (reason) => {
            if (done) return;
            done = true;
            resume(
              Effect.fail(
                new RelayUnreachable({ relay, detail: String(reason) }),
              ),
            );
          },
        );
        return Effect.sync(() => {
          done = true;
          handle?.close();
        });
      },
    );

  return {
    publish: (relays, event) =>
      Effect.forEach(relays, (relay) => publishToRelay(relay, event), {
        concurrency: "unbounded",
      }),
    subscribe: (relay, ...args) => {
      const open = subscribeToRelay(relay, ...args);
      return open.pipe(
        Effect.flatMap((reason) =>
          Effect.flatMap(
            Effect.promise(() =>
              authenticate(relay, reason).catch(() => false),
            ),
            (ok) => (ok ? open : Effect.succeed(reason)),
          ),
        ),
      );
    },
    fetch: (relay, ...args) => {
      const read = fetchFromRelay(relay, ...args);
      return read.pipe(
        Effect.catch((error) =>
          Effect.flatMap(
            Effect.promise(() =>
              authenticate(
                relay,
                error.detail?.replace(/^closed before EOSE: /, ""),
              ).catch(() => false),
            ),
            (ok) => (ok ? read : Effect.fail(error)),
          ),
        ),
      );
    },
    connect: (relays) =>
      Effect.promise(() =>
        Promise.any(relays.map(ensureRelay)).then(
          () => true,
          () => false,
        ),
      ),
  };
};

/**
 * nostr-tools closes a dropped connection once more when its idle timer ends,
 * and that would take the connection which replaced it out of the pool.
 */
class RelayConnections extends AbstractSimplePool {
  override async ensureRelay(
    ...args: Parameters<AbstractSimplePool["ensureRelay"]>
  ) {
    const relay = await super.ensureRelay(...args);
    relay.onclose = () => {
      if (this.relays.get(relay.url) === relay) this.relays.delete(relay.url);
    };
    return relay;
  }
}

/**
 * `subscribeWakeups` reports that the network may have changed or the app was
 * suspended: open connections are then checked, and the sleeping retries of
 * subscriptions and the outbox run. Closing a dead connection wakes them too.
 */
export const makeNostrTransportSimplePool = (options?: {
  allowInsecureLocalhost?: boolean | undefined;
  auth?: RelayAuth | undefined;
  subscribeWakeups?: SubscribeWakeups | undefined;
}): Layer.Layer<NostrTransport> =>
  Layer.effect(
    NostrTransport,
    Effect.gen(function* () {
      const wakeups = options?.subscribeWakeups;
      let wake = () => {};
      const sockets =
        wakeups &&
        makeRelaySockets((url) => {
          relays.close([url]);
          wake();
        });
      // Ping detects websockets dropped while nothing is sent. Reconnect must
      // stay OFF: nostr-tools re-fires subscriptions with
      // `since = lastEmitted + 1`, which strips the NIP-59 backdate margin
      // from gift-wrap filters and silently drops backdated wraps for the
      // rest of the session. A hard close instead lets the inbox machine
      // resubscribe with correct cursor-based filters — resubscribe policy
      // lives there, not in the transport.
      const relays = new RelayConnections({
        enablePing: sockets === undefined,
        enableReconnect: false,
        maxWaitForConnection: CONNECTION_TIMEOUT_MS,
        // linkstr's services verify the events they use; BIP-340 inside ws.onmessage stalls Hermes for seconds.
        verifyEvent: () => true,
        ...(sockets && { websocketImplementation: sockets.RelaySocket }),
      });
      const transport = makeRelayPoolTransport(
        yield* acquireRelayPool(() => relays),
        options,
      );
      return sockets
        ? {
            ...transport,
            woken: yield* acquireWoken((onWakeup) => {
              wake = onWakeup;
              return wakeups(onWakeup);
            }, sockets.askAll),
          }
        : transport;
    }),
  );

export const NostrTransportSimplePool = makeNostrTransportSimplePool();
