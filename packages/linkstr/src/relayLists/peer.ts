import { Effect, Schema, Result } from "effect";
import { NoReadRelaysConfigured } from "../domain/errors";
import { RelayUrl, type Pubkey } from "../domain/primitives";
import type { InspectorService } from "../inspector/Inspector";
import { inspectPlainOperation } from "../internal/inspectPlainOperation";
import type { SignedPlainEvent } from "../internal/nostrEvent";
import { decodeVerifiedPlainEvent } from "../internal/plainEvent";
import { fetchRawEvents } from "../internal/plainFetch";
import { nowSeconds } from "../internal/time";
import type { NostrTransportService } from "../services/NostrTransport";
import type { RelayPolicyService } from "../services/RelayPolicy";
import { decodeDmRelays, DM_RELAY_LIST_KIND } from "./dmRelays";

export const RELAY_LIST_KIND = 10002;
const NUTZAP_KIND = 10019;
const isRelay = Schema.is(RelayUrl);

interface DiscoveryContext {
  readonly transport: NostrTransportService;
  readonly relayPolicy: RelayPolicyService;
  readonly inspector: InspectorService;
}

export interface PeerPreferences {
  readonly dmRelays: readonly RelayUrl[];
  /** Null when the peer has no NIP-61 event. An empty list offers no sat mint. */
  readonly satMints: readonly string[] | null;
}

export const newest = (
  events: readonly SignedPlainEvent[],
  kind: number,
): SignedPlainEvent | undefined =>
  events
    .filter((event) => event.kind === kind)
    .sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id))[0];

export const additionalWriteRelays = (
  list: SignedPlainEvent | undefined,
  bootstrap: readonly RelayUrl[],
) => {
  const known = new Set(bootstrap.map((url) => new URL(url).href));
  const writes =
    list?.tags
      .flatMap(([tag, url, marker]) => {
        if (
          tag !== "r" ||
          (marker && marker !== "write") ||
          !isRelay(url) ||
          known.has(new URL(url).href)
        )
          return [];
        known.add(new URL(url).href);
        return [url];
      })
      .slice(0, 4) ?? [];
  return writes;
};

export const allowedPeerRelay = ({ readRelays }: RelayPolicyService) => {
  const loopback = readRelays.some(
    (relay) => new URL(relay).protocol === "ws:",
  );
  return (url: RelayUrl) => new URL(url).protocol === "wss:" || loopback;
};

const discover = (
  { transport, relayPolicy, inspector }: DiscoveryContext,
  peer: Pubkey,
  hints: readonly RelayUrl[],
) =>
  Effect.gen(function* () {
    const { readRelays } = relayPolicy;
    const allowed = allowedPeerRelay(relayPolicy);
    const bootstrap = [
      ...new Set([...readRelays, ...hints.filter(allowed).slice(0, 4)]),
    ];
    if (!bootstrap.length) return yield* new NoReadRelaysConfigured();
    const verified = new Set<string>();
    const fetch = (relays: readonly RelayUrl[]) =>
      fetchRawEvents(
        transport,
        relays,
        {
          authors: [peer],
          kinds: [RELAY_LIST_KIND, DM_RELAY_LIST_KIND, NUTZAP_KIND],
          limit: 3,
        },
        { perRelayTimeout: "2 seconds" },
      ).pipe(
        Effect.map(({ events }) =>
          events.flatMap((event) => {
            if (event.pubkey !== peer || verified.has(event.id)) return [];
            const decoded = decodeVerifiedPlainEvent(event);
            if (Result.isFailure(decoded)) return [];
            verified.add(event.id);
            return [decoded.success];
          }),
        ),
      );
    const events = yield* fetch(bootstrap);
    const list = newest(events, RELAY_LIST_KIND);
    const writes = additionalWriteRelays(list, bootstrap).filter(allowed);
    if (writes.length)
      events.push(
        ...(yield* fetch(writes).pipe(Effect.catch(() => Effect.succeed([])))),
      );
    const dm = newest(events, DM_RELAY_LIST_KIND);
    const nutzap = newest(events, NUTZAP_KIND);
    const dmRelays = dm
      ? [...new Set(decodeDmRelays(dm).filter(allowed))].slice(0, 3)
      : [];
    const satMints =
      nutzap?.tags.flatMap(([tag, url, ...units]) =>
        tag === "mint" && url && (!units.length || units.includes("sat"))
          ? [url]
          : [],
      ) ?? null;
    return {
      result: { dmRelays, satMints },
      eventIds: [list, dm, nutzap].flatMap((event) =>
        event ? [event.id] : [],
      ),
    };
  }).pipe(inspectPlainOperation(inspector, "relayLists.fetchPeer", { peer }));

interface Entry {
  expires: number;
  readonly lookup: ReturnType<typeof discover>;
  readonly hints: readonly RelayUrl[];
}

const caches = new WeakMap<RelayPolicyService, Map<Pubkey, Entry>>();

/** One lookup per peer across wrap verticals, scoped to this identity's runtime. */
export const fetchPeerPreferences = (
  context: DiscoveryContext,
  peer: Pubkey,
  hints: readonly RelayUrl[] = [],
) =>
  Effect.gen(function* () {
    const policy = context.relayPolicy;
    const cache = caches.get(policy) ?? new Map<Pubkey, Entry>();
    caches.set(policy, cache);
    const now = yield* nowSeconds;
    const previous = cache.get(peer);
    if (
      previous &&
      previous.expires > now &&
      hints.slice(0, 4).every((h) => previous.hints.includes(h))
    )
      return yield* previous.lookup;
    const mergedHints = [
      ...new Set([...hints, ...(previous?.hints ?? [])]),
    ].slice(0, 4);
    const lookup = yield* Effect.cached(
      discover(context, peer, mergedHints).pipe(
        Effect.tap(({ dmRelays }) =>
          Effect.sync(() => {
            entry.expires = now + (dmRelays.length ? 300 : 10);
          }),
        ),
        Effect.onExit((exit) =>
          Effect.sync(() => {
            if (exit._tag === "Failure" && cache.get(peer) === entry)
              cache.delete(peer);
          }),
        ),
      ),
    );
    const entry: Entry = { expires: now + 30, lookup, hints: mergedHints };
    if (!previous && cache.size >= 256)
      cache.delete(cache.keys().next().value ?? peer);
    cache.set(peer, entry);
    return yield* lookup;
  });
