import {
  Context,
  Duration,
  Effect,
  Layer,
  Schema as S,
  type Scope,
} from "effect";
import {
  SimplePool,
  type Event as NostrToolsEvent,
  type Filter,
} from "nostr-tools";
import {
  Pubkey,
  RelayPublishResult,
  RelayUnreachable,
  RelayUrl,
  type NostrSecretKey,
} from "./domain";
import type { SignedPlainEvent, SignedWrapEvent } from "./internal/plainEvent";
import { secp256k1PublicKey } from "./internal/secp256k1";

export interface LinkstrIdentityService {
  readonly pubkey: Pubkey;
  readonly secretKey: NostrSecretKey;
}
export class LinkstrIdentity extends Context.Service<
  LinkstrIdentity,
  LinkstrIdentityService
>()("linkstr/LinkstrIdentity") {
  static fromSecretKey(secretKey: NostrSecretKey) {
    return Layer.sync(LinkstrIdentity, () => ({
      pubkey: Pubkey.make(secp256k1PublicKey(secretKey)),
      secretKey,
    }));
  }
}
export interface RelayPolicyService {
  readonly readRelays: ReadonlyArray<RelayUrl>;
  readonly writeRelays: ReadonlyArray<RelayUrl>;
}
export class RelayPolicy extends Context.Service<
  RelayPolicy,
  RelayPolicyService
>()("linkstr/RelayPolicy") {
  static fixed(relays: RelayPolicyService) {
    return Layer.succeed(RelayPolicy, relays);
  }
}
export interface RequestOptions {
  readonly onRequestResent?: () => void;
}
export interface SubscribeOptions extends RequestOptions {
  readonly alreadyHaveEvent?: (id: string) => boolean;
  readonly onEose?: () => void;
}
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
  readonly connect?: (
    relays: ReadonlyArray<RelayUrl>,
  ) => Effect.Effect<boolean>;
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
  readonly eoseTimeout?: number;
}
export interface RelaySubscriptionHandle {
  readonly close: (reason?: string) => void;
}
export interface RelayConnection {
  readonly publish: (event: NostrToolsEvent) => Promise<string>;
  readonly subscribe: (
    filters: Array<Filter>,
    params: RelaySubscriptionParams,
  ) => RelaySubscriptionHandle;
}
export interface RelayPool {
  readonly ensureRelay: (
    url: string,
    params?: { connectionTimeout?: number },
  ) => Promise<RelayConnection>;
}
interface StoredReq {
  readonly onevent: (event: NostrToolsEvent) => void;
  readonly alreadyHaveEvent: ((id: string) => boolean) | undefined;
  readonly oneose: () => void;
  readonly ondeadline: () => void;
  readonly onclose: (reason: string) => void;
  readonly onresent: (() => void) | undefined;
}
const requestStored = (
  conn: RelayConnection,
  filters: ReadonlyArray<Filter>,
  eoseMs: number,
  p: StoredReq,
): RelaySubscriptionHandle => {
  const sent: Array<{ open: boolean; handle: RelaySubscriptionHandle | null }> =
    [];
  const seen = new Set<string>();
  let replaying = true;
  const end = (keep: (typeof sent)[number] | null) => {
    replaying = false;
    clearTimeout(timer);
    seen.clear();
    for (const r of sent)
      if (r !== keep && r.open) {
        r.open = false;
        r.handle?.close();
      }
  };
  const send = () => {
    const req: (typeof sent)[number] = { open: true, handle: null };
    sent.push(req);
    req.handle = conn.subscribe([...filters], {
      onevent: (e) => {
        if (!req.open) return;
        if (replaying) {
          if (seen.has(e.id)) return;
          seen.add(e.id);
        }
        p.onevent(e);
      },
      ...(p.alreadyHaveEvent ? { alreadyHaveEvent: p.alreadyHaveEvent } : {}),
      oneose: () => {
        if (!req.open || !replaying) return;
        end(req);
        p.oneose();
      },
      onclose: (reason) => {
        if (!req.open) return;
        req.open = false;
        end(null);
        p.onclose(reason);
      },
      eoseTimeout: eoseMs * 2,
    });
  };
  let timer = setTimeout(() => {
    p.onresent?.();
    send();
    if (!replaying) return;
    timer = setTimeout(() => {
      end(sent.at(-1) ?? null);
      p.ondeadline();
    }, eoseMs / 2);
  }, eoseMs / 2);
  send();
  return { close: () => end(null) };
};
export const makeRelayPoolTransport = (
  pool: RelayPool,
  o?: {
    allowInsecureLocalhost?: boolean | undefined;
    publishTimeout?: Duration.Duration;
    eoseTimeout?: Duration.Duration;
  },
): NostrTransportService => {
  const pubTimeout = o?.publishTimeout ?? Duration.seconds(10);
  const eoseMs = Duration.toMillis(o?.eoseTimeout ?? Duration.seconds(5));
  const ensure = (relay: RelayUrl) =>
    !S.is(RelayUrl)(relay) ||
    (new URL(relay).protocol !== "wss:" && o?.allowInsecureLocalhost !== true)
      ? Promise.reject(
          new Error("Relay requires WSS; loopback WS needs explicit opt-in"),
        )
      : pool.ensureRelay(relay, { connectionTimeout: 6_000 });
  const inFlight = new Map<string, Promise<string>>();
  const sendOnce = (
    relay: RelayUrl,
    ev: SignedWrapEvent | SignedPlainEvent,
  ) => {
    const k = `${relay} ${ev.id}`;
    const hit = inFlight.get(k);
    if (hit !== undefined) return hit;
    const p = ensure(relay)
      .then((c) => c.publish(ev))
      .finally(() => inFlight.delete(k));
    inFlight.set(k, p);
    return p;
  };
  const runReq = <A>(
    relay: RelayUrl,
    filters: ReadonlyArray<Filter>,
    mk: (
      resume: (eff: Effect.Effect<A, RelayUnreachable>) => void,
      close: () => void,
    ) => StoredReq,
  ) =>
    Effect.callback<A, RelayUnreachable>((resume) => {
      let handle: RelaySubscriptionHandle | null = null;
      let closed = false;
      const close = () => {
        closed = true;
        handle?.close();
      };
      const onFail = (reason: unknown) => {
        if (closed) return;
        closed = true;
        const err = new RelayUnreachable({ relay, detail: String(reason) });
        resume(Effect.fail(err));
      };
      ensure(relay).then((conn) => {
        if (!closed)
          handle = requestStored(conn, filters, eoseMs, mk(resume, close));
      }, onFail);
      return Effect.sync(close);
    });
  return {
    publish: (relays, ev) =>
      Effect.forEach(
        relays,
        (relay) =>
          Effect.tryPromise({
            try: () => sendOnce(relay, ev),
            catch: String,
          }).pipe(
            Effect.timeoutOrElse({
              duration: pubTimeout,
              orElse: () => Effect.fail("publish timed out"),
            }),
            Effect.match({
              onSuccess: (d) =>
                new RelayPublishResult({
                  relay,
                  accepted: true,
                  detail: d || null,
                }),
              onFailure: (detail) =>
                new RelayPublishResult({ relay, accepted: false, detail }),
            }),
          ),
        { concurrency: "unbounded" },
      ),
    subscribe: (relay, filters, onevent, sub) =>
      runReq<string>(relay, filters, (resume) => ({
        onevent,
        alreadyHaveEvent: sub?.alreadyHaveEvent,
        oneose: () => sub?.onEose?.(),
        ondeadline: () => sub?.onEose?.(),
        onclose: (r) => resume(Effect.succeed(r)),
        onresent: sub?.onRequestResent,
      })),
    fetch: (relay, filter, req) =>
      runReq<ReadonlyArray<NostrToolsEvent>>(
        relay,
        [filter],
        (resume, close) => {
          const evs: Array<NostrToolsEvent> = [];
          let done = false;
          const settle = (err: string | null) => {
            if (done) return;
            done = true;
            close();
            resume(
              err !== null && evs.length === 0
                ? Effect.fail(new RelayUnreachable({ relay, detail: err }))
                : Effect.succeed(evs),
            );
          };
          return {
            onevent: (e) => evs.push(e),
            alreadyHaveEvent: undefined,
            oneose: () => settle(null),
            ondeadline: () => settle(`no EOSE within ${eoseMs} ms`),
            onclose: (r) => settle(`closed before EOSE: ${r}`),
            onresent: req?.onRequestResent,
          };
        },
      ),
    connect: (relays) =>
      Effect.promise(() =>
        Promise.any(relays.map(ensure)).then(
          () => true,
          () => false,
        ),
      ),
  };
};
const acquireRelayPool = (
  make: () => RelayPool & { readonly destroy: () => void },
): Effect.Effect<RelayPool, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => ({
      pool: make(),
      open: new Set<RelaySubscriptionHandle>(),
    })),
    ({ pool, open }) =>
      Effect.sync(() => open.forEach((s) => s.close())).pipe(
        Effect.andThen(Effect.promise(() => Promise.resolve())),
        Effect.andThen(Effect.sync(() => pool.destroy())),
      ),
  ).pipe(
    Effect.map(({ pool, open }) => ({
      ensureRelay: async (url, params) => {
        const conn = await pool.ensureRelay(url, params);
        return {
          publish: (ev) => conn.publish(ev),
          subscribe: (filters, sp) => {
            const sub: RelaySubscriptionHandle = {
              close: (r) => {
                open.delete(sub);
                h.close(r);
              },
            };
            open.add(sub);
            const h = conn.subscribe(filters, {
              ...sp,
              onclose: (r) => {
                open.delete(sub);
                sp.onclose?.(r);
              },
            });
            return sub;
          },
        };
      },
    })),
  );
export const makeNostrTransportSimplePool = (o?: {
  allowInsecureLocalhost?: boolean | undefined;
}): Layer.Layer<NostrTransport> =>
  Layer.effect(
    NostrTransport,
    Effect.map(
      acquireRelayPool(() => {
        const pool = new SimplePool({
          enablePing: true,
          enableReconnect: false,
        });
        pool.verifyEvent = () => true;
        return pool;
      }),
      (pool) => makeRelayPoolTransport(pool, o),
    ),
  );
export const NostrTransportSimplePool = makeNostrTransportSimplePool();
