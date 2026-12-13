import * as Ef from "effect";
import { Duration as Dur, Effect as E, Layer, Schema as S } from "effect";
import { SimplePool, type Event as NTEv, type Filter } from "nostr-tools";
import {
  Pubkey,
  RelayPublishResult,
  RelayUnreachable,
  RelayUrl,
  type NostrSecretKey,
} from "./domain";
import type { SignedPlainEvent, SignedWrapEvent } from "./internal/plainEvent";
import { secp256k1PublicKey } from "./internal/secp256k1";

type RUrl = RelayUrl;
type Ev = SignedWrapEvent | SignedPlainEvent;
export interface LinkstrIdentityService {
  readonly pubkey: Pubkey;
  readonly secretKey: NostrSecretKey;
}
export class LinkstrIdentity extends Ef.Context.Service<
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
  readonly readRelays: ReadonlyArray<RUrl>;
  readonly writeRelays: ReadonlyArray<RUrl>;
}
export class RelayPolicy extends Ef.Context.Service<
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
    relays: ReadonlyArray<RUrl>,
    event: Ev,
  ) => E.Effect<ReadonlyArray<RelayPublishResult>>;
  readonly subscribe: (
    relay: RUrl,
    filters: ReadonlyArray<Filter>,
    onEvent: (e: NTEv) => void,
    options?: SubscribeOptions,
  ) => E.Effect<string, RelayUnreachable>;
  readonly fetch: (
    relay: RUrl,
    filter: Filter,
    options?: RequestOptions,
  ) => E.Effect<ReadonlyArray<NTEv>, RelayUnreachable>;
  readonly connect?: (relays: ReadonlyArray<RUrl>) => E.Effect<boolean>;
}
export class NostrTransport extends Ef.Context.Service<
  NostrTransport,
  NostrTransportService
>()("linkstr/NostrTransport") {}
export interface RelaySubscriptionParams {
  readonly onevent: (event: NTEv) => void;
  readonly alreadyHaveEvent?: (id: string) => boolean;
  readonly oneose?: () => void;
  readonly onclose?: (reason: string) => void;
  readonly eoseTimeout?: number;
}
export interface RelaySubscriptionHandle {
  readonly close: (reason?: string) => void;
}
export interface RelayConnection {
  readonly publish: (event: NTEv) => Promise<string>;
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
  readonly onevent: (e: NTEv) => void;
  readonly alreadyHaveEvent: ((id: string) => boolean) | undefined;
  readonly oneose: () => void;
  readonly ondeadline: () => void;
  readonly onclose: (r: string) => void;
  readonly onresent: (() => void) | undefined;
}
const requestStored = (
  conn: RelayConnection,
  fs: ReadonlyArray<Filter>,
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
    req.handle = conn.subscribe([...fs], {
      onevent: (e) => {
        if (!req.open || (replaying && seen.has(e.id))) return;
        if (replaying) seen.add(e.id);
        p.onevent(e);
      },
      ...(p.alreadyHaveEvent ? { alreadyHaveEvent: p.alreadyHaveEvent } : {}),
      oneose: () => req.open && replaying && (end(req), p.oneose()),
      onclose: (r) => req.open && ((req.open = false), end(null), p.onclose(r)),
      eoseTimeout: eoseMs * 2,
    });
  };
  let timer = setTimeout(() => {
    p.onresent?.();
    send();
    if (!replaying) return;
    timer = setTimeout(
      () => (end(sent.at(-1) ?? null), p.ondeadline()),
      eoseMs / 2,
    );
  }, eoseMs / 2);
  send();
  return { close: () => end(null) };
};
const isRelay = S.is(RelayUrl);
const pubRes = (relay: RUrl, accepted: boolean, detail: string | null) =>
  new RelayPublishResult({ relay, accepted, detail });
export const makeRelayPoolTransport = (
  pool: RelayPool,
  o?: {
    allowInsecureLocalhost?: boolean | undefined;
    publishTimeout?: Dur.Duration;
    eoseTimeout?: Dur.Duration;
  },
): NostrTransportService => {
  const pubTimeout = o?.publishTimeout ?? Dur.seconds(10);
  const eoseMs = Dur.toMillis(o?.eoseTimeout ?? Dur.seconds(5));
  const ensure = (r: RUrl) =>
    !isRelay(r) ||
    (new URL(r).protocol !== "wss:" && o?.allowInsecureLocalhost !== true)
      ? Promise.reject(
          new Error("Relay requires WSS; loopback WS needs explicit opt-in"),
        )
      : pool.ensureRelay(r, { connectionTimeout: 6_000 });
  const inFlight = new Map<string, Promise<string>>();
  const sendOnce = (r: RUrl, ev: Ev) => {
    const k = `${r} ${ev.id}`;
    let p = inFlight.get(k);
    if (!p) {
      p = ensure(r)
        .then((c) => c.publish(ev))
        .finally(() => inFlight.delete(k));
      inFlight.set(k, p);
    }
    return p;
  };
  const runReq = <A>(
    relay: RUrl,
    fs: ReadonlyArray<Filter>,
    mk: (
      resume: (eff: E.Effect<A, RelayUnreachable>) => void,
      close: () => void,
    ) => StoredReq,
  ) =>
    E.callback<A, RelayUnreachable>((resume) => {
      let [handle, closed]: [RelaySubscriptionHandle | null, boolean] = [
        null,
        false,
      ];
      const close = () => ((closed = true), handle?.close());
      ensure(relay).then(
        (c) =>
          !closed && (handle = requestStored(c, fs, eoseMs, mk(resume, close))),
        (r) =>
          !closed &&
          ((closed = true),
          resume(E.fail(new RelayUnreachable({ relay, detail: String(r) })))),
      );
      return E.sync(close);
    });
  return {
    publish: (relays, ev) =>
      E.forEach(
        relays,
        (r) =>
          E.tryPromise({ try: () => sendOnce(r, ev), catch: String }).pipe(
            E.timeoutOrElse({
              duration: pubTimeout,
              orElse: () => E.fail("publish timed out"),
            }),
            E.match({
              onSuccess: (d) => pubRes(r, true, d || null),
              onFailure: (d) => pubRes(r, false, d),
            }),
          ),
        { concurrency: "unbounded" },
      ),
    subscribe: (relay, fs, onevent, sub) =>
      runReq<string>(relay, fs, (resume) => ({
        onevent,
        alreadyHaveEvent: sub?.alreadyHaveEvent,
        oneose: () => sub?.onEose?.(),
        ondeadline: () => sub?.onEose?.(),
        onclose: (r) => resume(E.succeed(r)),
        onresent: sub?.onRequestResent,
      })),
    fetch: (relay, filter, req) =>
      runReq<ReadonlyArray<NTEv>>(relay, [filter], (resume, close) => {
        const evs: Array<NTEv> = [];
        let done = false;
        const settle = (err: string | null) => {
          if (done) return;
          done = true;
          close();
          resume(
            err !== null && evs.length === 0
              ? E.fail(new RelayUnreachable({ relay, detail: err }))
              : E.succeed(evs),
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
      }),
    connect: (relays) =>
      E.promise(() =>
        Promise.any(relays.map(ensure)).then(
          () => true,
          () => false,
        ),
      ),
  };
};
const acquireRelayPool = (
  make: () => RelayPool & { readonly destroy: () => void },
): E.Effect<RelayPool, never, Ef.Scope.Scope> =>
  E.acquireRelease(
    E.sync(() => ({ pool: make(), open: new Set<RelaySubscriptionHandle>() })),
    ({ pool, open }) =>
      E.sync(() => open.forEach((s) => s.close())).pipe(
        E.andThen(E.promise(() => Promise.resolve())),
        E.andThen(E.sync(() => pool.destroy())),
      ),
  ).pipe(
    E.map(({ pool, open }) => ({
      ensureRelay: async (url, params) => {
        const conn = await pool.ensureRelay(url, params);
        return {
          publish: (ev) => conn.publish(ev),
          subscribe: (fs, sp) => {
            const sub: RelaySubscriptionHandle = {
              close: (r) => (open.delete(sub), h.close(r)),
            };
            open.add(sub);
            const h = conn.subscribe(fs, {
              ...sp,
              onclose: (r) => (open.delete(sub), sp.onclose?.(r)),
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
    E.map(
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
