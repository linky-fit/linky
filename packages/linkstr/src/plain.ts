import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, randomBytes } from "@noble/hashes/utils.js";
import {
  Context,
  Duration,
  Effect,
  Filter,
  Layer,
  Option,
  Predicate,
  Result,
  Schema as S,
  Semaphore,
  Stream,
  Struct,
} from "effect";
import type {
  Event as NostrToolsEvent,
  Filter as NostrFilter,
} from "nostr-tools";
import { encrypt } from "nostr-tools/nip44";
import { Inspector } from "./diagnostics";
import * as D from "./domain";
import * as Del from "./internal/delivery";
import * as I from "./internal/plainEvent";
import { nip44ConversationKey } from "./internal/secp256k1";
import { NostrTransport, RelayPolicy } from "./services";
import { PrivateImage } from "./wraps";

type FetchMany<T> = Effect.Effect<
  ReadonlyArray<T>,
  D.AllRelaysUnreachable | D.NoReadRelaysConfigured
>;
const reqRelays = (rs: ReadonlyArray<D.RelayUrl>) =>
  rs.length === 0 ? new D.NoReadRelaysConfigured() : Effect.succeed(rs);
const watchVerified = <A>(
  ctx: Effect.Success<typeof Del.makeDeliveryContext>,
  relays: ReadonlyArray<D.RelayUrl>,
  filter: NostrFilter,
  delay: Duration.Duration | undefined,
  decode: (e: I.SignedPlainEvent) => A | null,
) =>
  Effect.gen(function* () {
    const raw = yield* Del.openWatchQueue(
      ctx.transport,
      yield* reqRelays(relays),
      [[filter]],
      delay,
    );
    return Stream.fromQueue(raw).pipe(
      Stream.filterMap(
        Filter.fromPredicateOption((r) =>
          Result.match(I.decodeVerifiedPlainEvent(r), {
            onFailure: () => Option.none<A>(),
            onSuccess: (v) => Option.fromNullishOr(decode(v)),
          }),
        ),
      ),
    );
  });

// --- App data (NIP-78 kind 30078) ---
export const APP_DATA_KIND = 30078;
export const AppDataIdentifier = I.NonEmptyTrimmed.pipe(
  S.brand("AppDataIdentifier"),
);
export type AppDataIdentifier = typeof AppDataIdentifier.Type;
export class AppDataDraft extends S.Class<AppDataDraft>("AppDataDraft")({
  identifier: AppDataIdentifier,
  tags: S.Array(
    S.Array(S.String).check(
      S.makeFilter((t: ReadonlyArray<string>) => t[0] !== "d", {
        expected: "a tag other than d",
      }),
    ),
  ).pipe(
    S.withDecodingDefaultType(Effect.succeed([])),
    S.withConstructorDefault(Effect.succeed([])),
  ),
  content: S.String,
}) {}
export class AppDataQuery extends S.Class<AppDataQuery>("AppDataQuery")({
  authors: S.optional(S.Array(D.Pubkey)),
  identifiers: S.optional(S.Array(AppDataIdentifier)),
  taggedPubkeys: S.optional(S.Array(D.Pubkey)),
  since: S.optional(D.UnixSeconds),
}) {}
export class AppDataEvent extends S.Class<AppDataEvent>("AppDataEvent")({
  eventId: D.EventId,
  author: D.Pubkey,
  identifier: AppDataIdentifier,
  tags: I.NostrTags,
  content: S.String,
  createdAt: D.UnixSeconds,
  event: I.SignedPlainEvent,
}) {}
export interface AppDataWatchOptions {
  readonly resubscribeDelay?: Duration.Duration;
}
const decId = S.decodeUnknownOption(AppDataIdentifier);
const appDataFilter = (q: AppDataQuery): NostrFilter => ({
  kinds: [APP_DATA_KIND],
  ...(q.authors ? { authors: [...q.authors] } : {}),
  ...(q.identifiers ? { "#d": [...q.identifiers] } : {}),
  ...(q.taggedPubkeys ? { "#p": [...q.taggedPubkeys] } : {}),
  ...(q.since !== undefined ? { since: q.since } : {}),
});
const decAppData = (e: I.SignedPlainEvent): AppDataEvent | null =>
  e.kind !== APP_DATA_KIND
    ? null
    : Option.match(decId(I.firstTagValue(e.tags, "d")), {
        onNone: () => null,
        onSome: (identifier) =>
          new AppDataEvent({
            eventId: e.id,
            author: e.pubkey,
            identifier,
            tags: e.tags,
            content: e.content,
            createdAt: e.created_at,
            event: e,
          }),
      });
const slotOf = (e: AppDataEvent) => `${e.author}:${e.identifier}`;
const matchesQ = (e: AppDataEvent, q: AppDataQuery) => {
  const ps = I.tagValues(e.tags, "p");
  return (
    (q.authors?.includes(e.author) ?? true) &&
    (q.identifiers?.includes(e.identifier) ?? true) &&
    (q.taggedPubkeys?.some((pk) => ps.includes(pk)) ?? true) &&
    (q.since === undefined || e.createdAt >= q.since)
  );
};
const makeAppData = Effect.map(Del.makeDeliveryContext, (ctx) => {
  const locks = new Map<AppDataIdentifier, Semaphore.Semaphore>();
  const publishedAt = new Map<AppDataIdentifier, D.UnixSeconds>();
  const lockOf = (id: AppDataIdentifier) => {
    const s = locks.get(id) ?? Semaphore.makeUnsafe(1);
    locks.set(id, s);
    return s;
  };
  return {
    publish: (d: AppDataDraft) =>
      lockOf(d.identifier).withPermit(
        Effect.suspend(() =>
          Del.deliverAndInspectPlain(
            ctx,
            "appData.publish",
            { identifier: d.identifier, tags: d.tags },
            {
              kind: APP_DATA_KIND,
              tags: [["d", d.identifier], ...d.tags.map((t) => [...t])],
              content: d.content,
            },
            publishedAt.get(d.identifier),
          ),
        ).pipe(
          Effect.tap((r) =>
            Effect.sync(() => void publishedAt.set(d.identifier, r.sentAt)),
          ),
        ),
      ),
    fetch: (q: AppDataQuery): FetchMany<AppDataEvent> =>
      Effect.gen(function* () {
        const rs = yield* reqRelays(ctx.relayPolicy.readRelays);
        const { events } = yield* Del.fetchRawEvents(
          ctx.transport,
          rs,
          appDataFilter(q),
          { perRelayTimeout: Duration.seconds(5) },
        );
        const newest = new Map<string, AppDataEvent>();
        for (const e of Del.toPlainEvents(events)) {
          const d = decAppData(e);
          if (d !== null && matchesQ(d, q) && !newest.has(slotOf(d)))
            newest.set(slotOf(d), d);
        }
        const result = [...newest.values()];
        return { result, eventIds: result.map((e) => e.eventId) };
      }).pipe(Del.inspectPlainOperation(ctx.inspector, "appData.fetch", q)),
    watch: (q: AppDataQuery, o?: AppDataWatchOptions) => {
      const seen = new Map<string, number>();
      return watchVerified(
        ctx,
        ctx.relayPolicy.readRelays,
        appDataFilter(q),
        o?.resubscribeDelay,
        (v) => {
          const e = decAppData(v);
          if (e === null || !matchesQ(e, q)) return null;
          if (e.createdAt <= (seen.get(slotOf(e)) ?? -1)) return null;
          seen.set(slotOf(e), e.createdAt);
          return e;
        },
      );
    },
  } as const;
});
export class AppData extends Context.Service<AppData>()("linkstr/AppData", {
  make: makeAppData,
}) {
  static readonly layer = Layer.effect(this, this.make);
}

// --- Mute list (NIP-51 kind 10000) ---
const MUTE_LIST_KIND = 10000;
export class MuteListChange extends S.Class<MuteListChange>("MuteListChange")({
  pubkey: D.Pubkey,
  muted: S.Boolean,
  at: D.UnixSeconds,
}) {}
export class FetchedMuteList extends S.Class<FetchedMuteList>(
  "FetchedMuteList",
)({
  eventId: D.EventId,
  pubkeys: S.Array(D.Pubkey),
  changes: S.Array(MuteListChange),
  createdAt: D.UnixSeconds,
}) {}
export interface PublishMuteListOptions {
  readonly changes?: ReadonlyArray<MuteListChange>;
  readonly replaces?: D.UnixSeconds;
}
export interface MuteListWatchOptions {
  readonly resubscribeDelay?: Duration.Duration;
}
const decChangeTags = S.decodeUnknownOption(
  S.fromJsonString(S.Array(S.Array(S.String))),
);
const decChanges = (content: string, key: Uint8Array) => {
  const pt = content ? I.tryDecryptNip44(content, key) : null;
  const tags = pt === null ? [] : Option.getOrElse(decChangeTags(pt), () => []);
  return tags.flatMap(([k, pk, at]) => {
    const s = Number(at);
    return (k === "muted" || k === "unmuted") &&
      pk !== undefined &&
      D.isPubkey(pk) &&
      Number.isSafeInteger(s) &&
      s > 0
      ? [
          new MuteListChange({
            pubkey: pk,
            muted: k === "muted",
            at: D.UnixSeconds.make(s),
          }),
        ]
      : [];
  });
};
const makeMuteList = Effect.map(Del.makeDeliveryContext, (ctx) => {
  const ownKey = nip44ConversationKey(
    ctx.identity.secretKey,
    ctx.identity.pubkey,
  );
  const allRelays = () => [
    ...new Set([...ctx.relayPolicy.readRelays, ...ctx.relayPolicy.writeRelays]),
  ];
  const filter = { kinds: [MUTE_LIST_KIND], authors: [ctx.identity.pubkey] };
  const isOwn = (e: I.SignedPlainEvent) =>
    e.pubkey === ctx.identity.pubkey && e.kind === MUTE_LIST_KIND;
  const decode = (e: I.SignedPlainEvent) =>
    new FetchedMuteList({
      eventId: e.id,
      pubkeys: [...new Set(I.tagValues(e.tags, "p"))].filter(D.isPubkey),
      changes: decChanges(e.content, ownKey),
      createdAt: D.UnixSeconds.make(e.created_at),
    });
  return {
    publishMuteList: (
      pubkeys: ReadonlyArray<D.Pubkey>,
      o: PublishMuteListOptions = {},
    ) =>
      Del.deliverAndInspectPlain(
        ctx,
        "muteList.publish",
        pubkeys,
        {
          kind: MUTE_LIST_KIND,
          tags: pubkeys.map((p): Array<string> => ["p", p]),
          content:
            (o.changes ?? []).length === 0
              ? ""
              : encrypt(
                  JSON.stringify(
                    (o.changes ?? []).map((c) => [
                      c.muted ? "muted" : "unmuted",
                      c.pubkey,
                      String(c.at),
                    ]),
                  ),
                  ownKey,
                ),
        },
        o.replaces,
      ),
    fetchOwnMuteList: () =>
      Effect.gen(function* () {
        const { events, failures } = yield* Del.fetchRawEvents(
          ctx.transport,
          yield* reqRelays(allRelays()),
          filter,
          { perRelayTimeout: Duration.seconds(4) },
        );
        const newest = Del.toPlainEvents(events).find(isOwn);
        if (newest === undefined && failures.length > 0)
          return yield* new D.SomeRelaysUnanswered({ failures });
        return newest === undefined
          ? { result: null, eventIds: [] }
          : { result: decode(newest), eventIds: [newest.id] };
      }).pipe(
        Del.inspectPlainOperation(ctx.inspector, "muteList.fetchOwn", null),
      ),
    watchOwnMuteList: (o?: MuteListWatchOptions) => {
      let newest = 0;
      return watchVerified(
        ctx,
        allRelays(),
        filter,
        o?.resubscribeDelay,
        (v) => {
          if (!isOwn(v) || v.created_at <= newest) return null;
          newest = v.created_at;
          return decode(v);
        },
      );
    },
  } as const;
});
export class MuteList extends Context.Service<MuteList>()("linkstr/MuteList", {
  make: makeMuteList,
}) {
  static readonly layer = Layer.effect(this, this.make);
}

// --- Relay lists (NIP-65 kind 10002 & NIP-17 kind 10050) ---
const RELAY_LIST_KIND = 10002;
const DM_RELAY_LIST_KIND = 10050;
export class RelayListEntry extends S.Class<RelayListEntry>("RelayListEntry")({
  relay: D.RelayUrl,
  marker: S.NullOr(S.Literals(["read", "write"])),
}) {}
export class RelayListsDraft extends S.Class<RelayListsDraft>(
  "RelayListsDraft",
)({ relays: S.Array(RelayListEntry), dmRelays: S.Array(D.RelayUrl) }) {}
export class RelayListsReceipt extends S.Class<RelayListsReceipt>(
  "RelayListsReceipt",
)({ relayList: D.PlainEventReceipt, dmRelayList: D.PlainEventReceipt }) {}
export class FetchedRelayLists extends S.Class<FetchedRelayLists>(
  "FetchedRelayLists",
)({
  relays: S.NullOr(S.Array(RelayListEntry)),
  relaysUpdatedAt: S.NullOr(D.UnixSeconds),
  dmRelays: S.NullOr(S.Array(D.RelayUrl)),
  dmRelaysUpdatedAt: S.NullOr(D.UnixSeconds),
}) {}
const isRelay = S.is(D.RelayUrl);
const isMarker = (v: string): v is "read" | "write" =>
  v === "read" || v === "write";
const makeRelayLists = Effect.map(Del.makeDeliveryContext, (ctx) => ({
  publishRelayLists: (d: RelayListsDraft) =>
    Effect.gen(function* () {
      const [rl, dm] = yield* Effect.all(
        [
          Effect.result(
            Del.deliverPlainEvent(ctx, {
              kind: RELAY_LIST_KIND,
              tags: d.relays.map((e) =>
                e.marker ? ["r", e.relay, e.marker] : ["r", e.relay],
              ),
              content: "",
            }),
          ),
          Effect.result(
            Del.deliverPlainEvent(ctx, {
              kind: DM_RELAY_LIST_KIND,
              tags: d.dmRelays.map((r) => ["relay", r]),
              content: "",
            }),
          ),
        ],
        { concurrency: "unbounded" },
      );
      if (Result.isFailure(rl)) return yield* rl.failure;
      if (Result.isFailure(dm)) return yield* dm.failure;
      const result = new RelayListsReceipt({
        relayList: rl.success,
        dmRelayList: dm.success,
      });
      return { result, eventIds: [rl.success.eventId, dm.success.eventId] };
    }).pipe(Del.inspectPlainOperation(ctx.inspector, "relayLists.publish", d)),
  fetchOwnRelayLists: () =>
    Effect.gen(function* () {
      const evs = yield* Del.fetchPlainEvents(
        ctx.transport,
        yield* reqRelays(ctx.relayPolicy.readRelays),
        {
          kinds: [RELAY_LIST_KIND, DM_RELAY_LIST_KIND],
          authors: [ctx.identity.pubkey],
        },
        { perRelayTimeout: Duration.seconds(8) },
      );
      const own = evs.filter((e) => e.pubkey === ctx.identity.pubkey);
      const rl = own.find((e) => e.kind === RELAY_LIST_KIND) ?? null;
      const dm = own.find((e) => e.kind === DM_RELAY_LIST_KIND) ?? null;
      return {
        result: new FetchedRelayLists({
          relays: rl
            ? I.tagsNamed(rl.tags, "r").flatMap(([, u, m]) =>
                u && isRelay(u)
                  ? [
                      new RelayListEntry({
                        relay: u,
                        marker: m && isMarker(m) ? m : null,
                      }),
                    ]
                  : [],
              )
            : null,
          relaysUpdatedAt: rl?.created_at ?? null,
          dmRelays: dm ? I.tagValues(dm.tags, "relay").filter(isRelay) : null,
          dmRelaysUpdatedAt: dm?.created_at ?? null,
        }),
        eventIds: [rl, dm].flatMap((e) => (e ? [e.id] : [])),
      };
    }).pipe(
      Del.inspectPlainOperation(ctx.inspector, "relayLists.fetchOwn", null),
    ),
}));
export class RelayLists extends Context.Service<RelayLists>()(
  "linkstr/RelayLists",
  { make: makeRelayLists },
) {
  static readonly layer = Layer.effect(this, this.make);
}

// --- Profiles ---
const PROFILE_KIND = 0;
const STATUS_KIND = 30315;
const STATUS_D_GENERAL = "general";
export const PROFILE_SEARCH_DEFAULT_LIMIT = 6;
export const PROFILE_SEARCH_OVERFETCH_FACTOR = 4;
export const PROFILE_SEARCH_DEADLINE: Duration.Input = "2500 millis";
export class ProfileMetadata extends S.Class<ProfileMetadata>(
  "ProfileMetadata",
)({
  name: S.optional(S.String),
  displayName: S.optional(S.String),
  picture: S.optional(S.String),
  lud16: S.optional(S.String),
  lud06: S.optional(S.String),
  nip05: S.optional(S.String),
  about: S.optional(S.String),
  extraFields: S.optional(S.Record(S.String, S.Unknown)),
}) {}
export class StatusDraft extends S.Class<StatusDraft>("StatusDraft")({
  content: S.String,
  expiresAt: S.optional(D.UnixSeconds),
}) {}
export class ProfileUpdated extends S.TaggedClass<ProfileUpdated>()(
  "ProfileUpdated",
  { pubkey: D.Pubkey, metadata: ProfileMetadata, updatedAt: D.UnixSeconds },
) {}
export class StatusUpdated extends S.TaggedClass<StatusUpdated>()(
  "StatusUpdated",
  {
    pubkey: D.Pubkey,
    content: S.String,
    expiresAt: S.NullOr(D.UnixSeconds),
    updatedAt: D.UnixSeconds,
  },
) {}
export const ProfileWatchEvent = S.Union([ProfileUpdated, StatusUpdated]);
export type ProfileWatchEvent = typeof ProfileWatchEvent.Type;
export const ProfileDropReason = S.Literals([
  "malformed-event",
  "invalid-signature",
  "unwatched-author",
  "unsupported-kind",
  "malformed-profile",
  "other-d-tag",
  "expired",
  "stale",
]);
export type ProfileDropReason = typeof ProfileDropReason.Type;
export class ProfileEventDropped extends S.TaggedClass<ProfileEventDropped>()(
  "ProfileEventDropped",
  { eventId: S.NullOr(D.EventId), reason: ProfileDropReason },
) {}
export class ProfileFetchResult extends S.Class<ProfileFetchResult>(
  "ProfileFetchResult",
)({ profile: S.NullOr(ProfileUpdated), status: S.NullOr(StatusUpdated) }) {}
export class ProfileFetchEntry extends S.Class<ProfileFetchEntry>(
  "ProfileFetchEntry",
)({
  pubkey: D.Pubkey,
  profile: S.NullOr(ProfileUpdated),
  status: S.NullOr(StatusUpdated),
}) {}
export class DiscoveredProfile extends S.Class<DiscoveredProfile>(
  "DiscoveredProfile",
)({
  pubkey: D.Pubkey,
  lastActiveAt: D.UnixSeconds,
  metadata: ProfileMetadata,
}) {}
export class ProfileSearchHit extends S.Class<ProfileSearchHit>(
  "ProfileSearchHit",
)({ pubkey: D.Pubkey, metadata: ProfileMetadata, updatedAt: D.UnixSeconds }) {}
export interface FetchProfileOptions {
  readonly requireStatusAnswer?: boolean;
}
export interface DiscoverActiveProfilesOptions {
  readonly activityKinds?: ReadonlyArray<number>;
  readonly activeWindowSeconds?: number;
  readonly authorScanLimit?: number;
}
export interface SearchProfilesOptions {
  readonly limit?: number;
  readonly searchRelays?: ReadonlyArray<D.RelayUrl>;
  readonly deadline?: Duration.Input;
  readonly preferredDomains?: ReadonlyArray<string>;
  readonly onHits?: (hits: ReadonlyArray<ProfileSearchHit>) => void;
}
export interface RankedProfileSearchHit {
  readonly hit: ProfileSearchHit;
  readonly eventId: D.EventId;
}
export interface ProfileSearchRankingOptions {
  readonly preferredDomains?: ReadonlyArray<string>;
}
export interface ProfileWatchOptions {
  readonly resubscribeDelay?: Duration.Duration;
  readonly knownUpdatedAt?: (
    pubkey: D.Pubkey,
    kind: number,
  ) => number | undefined;
}
const KNOWN_KEYS = new Set([
  "name",
  "display_name",
  "displayName",
  "picture",
  "image",
  "lud16",
  "lud06",
  "nip05",
  "about",
]);
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const nonEmpty = (v: string | undefined) => (v === "" ? undefined : v);
const decodeProfileMetadata = (raw: string): Option.Option<ProfileMetadata> => {
  try {
    const w: unknown = JSON.parse(raw);
    if (!Predicate.isObject(w) || Array.isArray(w)) return Option.none();
    const extra = Object.entries(w).filter(([k]) => !KNOWN_KEYS.has(k));
    return Option.some(
      new ProfileMetadata({
        name: str(w["name"]),
        displayName: str(w["display_name"]) ?? str(w["displayName"]),
        picture: str(w["picture"]) ?? str(w["image"]),
        lud16: str(w["lud16"]),
        lud06: str(w["lud06"]),
        nip05: str(w["nip05"]),
        about: str(w["about"]),
        ...(extra.length === 0
          ? {}
          : { extraFields: Object.fromEntries(extra) }),
      }),
    );
  } catch {
    return Option.none();
  }
};
const encodeProfileContent = (m: ProfileMetadata): string =>
  JSON.stringify({
    ...m.extraFields,
    name: nonEmpty(m.name),
    display_name: nonEmpty(m.displayName),
    picture: nonEmpty(m.picture),
    lud16: nonEmpty(m.lud16),
    lud06: nonEmpty(m.lud06),
    nip05: nonEmpty(m.nip05),
    about: nonEmpty(m.about),
  });
const decodeProfileEvent = (
  e: I.SignedPlainEvent,
): Result.Result<ProfileUpdated, ProfileDropReason> =>
  Option.match(decodeProfileMetadata(e.content), {
    onNone: () => Result.fail("malformed-profile"),
    onSome: (metadata) =>
      Result.succeed(
        new ProfileUpdated({
          pubkey: e.pubkey,
          metadata,
          updatedAt: e.created_at,
        }),
      ),
  });
const decodeStatusEvent = (
  e: I.SignedPlainEvent,
  now: D.UnixSeconds,
): Result.Result<StatusUpdated, ProfileDropReason> => {
  if (I.firstTagValue(e.tags, "d") !== STATUS_D_GENERAL)
    return Result.fail("other-d-tag");
  const exp = I.firstTagValue(e.tags, "expiration");
  const n = exp === null ? null : Number.parseInt(exp, 10);
  const expiresAt = n !== null && D.isUnixSeconds(n) ? n : null;
  return expiresAt !== null && expiresAt <= now
    ? Result.fail("expired")
    : Result.succeed(
        new StatusUpdated({
          pubkey: e.pubkey,
          content: e.content,
          expiresAt,
          updatedAt: e.created_at,
        }),
      );
};
const profileFilters = (authors: ReadonlyArray<D.Pubkey>): Array<NostrFilter> =>
  I.chunkAuthors(authors).flatMap((chunk) =>
    [PROFILE_KIND, STATUS_KIND].map((kind) => ({
      kinds: [kind],
      authors: chunk,
    })),
  );
const fold = (v: string) =>
  v
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLocaleLowerCase()
    .trim();
const searchTokens = (q: string) => fold(q).split(/\s+/).filter(Boolean);
const folded = (fs: ReadonlyArray<string | undefined>) =>
  fs.filter((f): f is string => f !== undefined).map(fold);
export const prefixSearchQuery = (q: string): string | undefined => {
  const t = q.trim();
  return !/[*"]/.test(t) && (t.split(/\s+/).at(-1) ?? "").length >= 3
    ? `${t}*`
    : undefined;
};
export const profileMatchesSearchQuery = (
  m: ProfileMetadata,
  q: string,
): boolean => {
  const ts = searchTokens(q);
  if (ts.length === 0) return false;
  const hay = folded([m.name, m.displayName, m.nip05, m.lud16, m.about]).join(
    "\n",
  );
  return ts.every((t) => hay.includes(t));
};
export const createProfileSearchCollector = (
  query: string,
  o: ProfileSearchRankingOptions = {},
) => {
  const byAuthor = new Map<
    D.Pubkey,
    {
      newest: I.SignedPlainEvent;
      meta: ProfileMetadata | null;
      pos: number;
      relays: Set<D.RelayUrl>;
    }
  >();
  const metaOf = (e: I.SignedPlainEvent) =>
    Option.getOrNull(decodeProfileMetadata(e.content));
  const [needle, tokens, domains] = [
    fold(query),
    searchTokens(query),
    (o.preferredDomains ?? []).map((d) => `@${d.toLowerCase()}`),
  ];
  return {
    add: (relay: D.RelayUrl, raws: ReadonlyArray<NostrToolsEvent>): void => {
      const pos = new Map<D.Pubkey, number>();
      for (const raw of raws) {
        const d = I.decodeVerifiedPlainEvent(raw);
        if (Result.isFailure(d) || d.success.kind !== PROFILE_KIND) continue;
        const e = d.success;
        const p = pos.get(e.pubkey) ?? pos.size;
        pos.set(e.pubkey, p);
        const cur = byAuthor.get(e.pubkey);
        if (!cur) {
          byAuthor.set(e.pubkey, {
            newest: e,
            meta: metaOf(e),
            pos: p,
            relays: new Set([relay]),
          });
          continue;
        }
        cur.relays.add(relay);
        cur.pos = Math.min(cur.pos, p);
        if (e.created_at > cur.newest.created_at) {
          cur.newest = e;
          cur.meta = metaOf(e);
        }
      }
    },
    top: (limit: number): Array<RankedProfileSearchHit> => {
      const scored: Array<{ ranked: RankedProfileSearchHit; score: number }> =
        [];
      for (const [pubkey, c] of byAuthor) {
        const m = c.meta;
        if (!m || !profileMatchesSearchQuery(m, query)) continue;
        const names = folded([m.name, m.displayName]);
        const tier = names.includes(needle)
          ? 0
          : names.some((n) => n.startsWith(needle))
            ? 1
            : tokens.every((t) => names.some((n) => n.includes(t)))
              ? 2
              : 3;
        const pref = domains.some((s) =>
          [m.nip05, m.lud16].some((f) => f?.toLowerCase().endsWith(s)),
        );
        const score =
          (pref ? -1000 : 0) +
          tier * 100 +
          Math.min(c.pos, 50) -
          (m.nip05 ? 20 : 0) -
          (m.picture ? 10 : 0) -
          (c.relays.size - 1) * 15;
        const hit = new ProfileSearchHit({
          pubkey,
          metadata: m,
          updatedAt: c.newest.created_at,
        });
        scored.push({ score, ranked: { eventId: c.newest.id, hit } });
      }
      scored.sort(
        (a, b) =>
          a.score - b.score || b.ranked.hit.updatedAt - a.ranked.hit.updatedAt,
      );
      return scored.slice(0, limit).map(({ ranked }) => ranked);
    },
  } as const;
};
const pickNewest = <A>(
  evs: ReadonlyArray<I.SignedPlainEvent>,
  kind: number,
  decode: (e: I.SignedPlainEvent) => Result.Result<A, unknown>,
) => {
  for (const e of evs) {
    if (e.kind !== kind) continue;
    const d = decode(e);
    if (Result.isSuccess(d)) return { fact: d.success, eventId: e.id };
  }
  return null;
};
const makeProfiles = Effect.gen(function* () {
  const ctx = yield* Del.makeDeliveryContext;
  const readRelays = () => reqRelays(ctx.relayPolicy.readRelays);
  const fetchEntries = (
    pubkeys: ReadonlyArray<D.Pubkey>,
    requiredKinds: ReadonlyArray<number> = [],
  ) =>
    Effect.gen(function* () {
      const relays = yield* readRelays();
      const authors = [...new Set(pubkeys)];
      if (authors.length === 0)
        return {
          result: new Array<ProfileFetchEntry>(),
          eventIds: new Array<D.EventId>(),
        };
      const filters = profileFilters(authors);
      const outs = yield* Effect.forEach(
        filters,
        (f) => Effect.result(Del.fetchPlainEvents(ctx.transport, relays, f)),
        { concurrency: 4 },
      );
      const ok = outs.filter(Result.isSuccess);
      const firstFail = outs.find(Result.isFailure);
      if (ok.length === 0 && firstFail)
        return yield* Effect.fail(firstFail.failure);
      const reqFail = outs.find(
        (o, i) =>
          Result.isFailure(o) &&
          filters[i]?.kinds?.some((k) => requiredKinds.includes(k)),
      );
      if (reqFail && Result.isFailure(reqFail))
        return yield* Effect.fail(reqFail.failure);
      const now = yield* I.nowSeconds;
      const byAuthor = new Map<D.Pubkey, Array<I.SignedPlainEvent>>();
      for (const e of ok.flatMap(({ success }) => success))
        byAuthor.set(e.pubkey, [...(byAuthor.get(e.pubkey) ?? []), e]);
      const eventIds: Array<D.EventId> = [];
      const result = authors.map((pubkey) => {
        const evs = byAuthor.get(pubkey) ?? [];
        const p = pickNewest(evs, PROFILE_KIND, decodeProfileEvent);
        const s = pickNewest(evs, STATUS_KIND, (e) =>
          decodeStatusEvent(e, now),
        );
        if (p) eventIds.push(p.eventId);
        if (s) eventIds.push(s.eventId);
        return new ProfileFetchEntry({
          pubkey,
          profile: p?.fact ?? null,
          status: s?.fact ?? null,
        });
      });
      return { result, eventIds };
    });
  return {
    publishProfile: (m: ProfileMetadata) =>
      Del.deliverAndInspectPlain(ctx, "profiles.publishProfile", m, {
        kind: PROFILE_KIND,
        tags: [],
        content: encodeProfileContent(m),
      }),
    publishStatus: (d: StatusDraft) =>
      Del.deliverAndInspectPlain(ctx, "profiles.publishStatus", d, {
        kind: STATUS_KIND,
        tags: [
          ["d", STATUS_D_GENERAL],
          ...(d.expiresAt === undefined
            ? []
            : [["expiration", String(d.expiresAt)]]),
        ],
        content: d.content,
      }),
    republishOwnProfile: () =>
      Effect.gen(function* () {
        const { readRelays: rr, writeRelays: wr } = ctx.relayPolicy;
        const pk = ctx.identity.pubkey;
        const f = { kinds: [PROFILE_KIND], authors: [pk] };
        const answers = (yield* Effect.forEach(
          [...new Set([...rr, ...wr])],
          (relay) =>
            Del.fetchPlainEvents(ctx.transport, [relay], f).pipe(
              Effect.map((evs) => ({
                relay,
                held:
                  evs.find((e) => e.kind === PROFILE_KIND && e.pubkey === pk) ??
                  null,
              })),
              Effect.option,
            ),
          { concurrency: "unbounded" },
        )).flatMap(Option.toArray);
        const newest = answers.reduce<I.SignedPlainEvent | null>(
          (b, { held }) =>
            held && (!b || held.created_at > b.created_at) ? held : b,
          null,
        );
        if (!newest) return { result: [], eventIds: [] };
        const lacking = answers
          .filter(
            ({ relay, held }) =>
              wr.includes(relay) &&
              (!held || held.created_at < newest.created_at),
          )
          .map(({ relay }) => relay);
        return {
          result: lacking.length
            ? yield* ctx.transport.publish(lacking, newest)
            : [],
          eventIds: [newest.id],
        };
      }).pipe(
        Del.inspectPlainOperation(
          ctx.inspector,
          "profiles.republishOwnProfile",
          null,
        ),
      ),
    fetchProfile: (pubkey: D.Pubkey, o: FetchProfileOptions = {}) =>
      fetchEntries(
        [pubkey],
        o.requireStatusAnswer ? [PROFILE_KIND, STATUS_KIND] : [PROFILE_KIND],
      ).pipe(
        Effect.map(({ result: [r], eventIds }) => ({
          result: new ProfileFetchResult({
            profile: r?.profile ?? null,
            status: r?.status ?? null,
          }),
          eventIds,
        })),
        Del.inspectPlainOperation(
          ctx.inspector,
          "profiles.fetchProfile",
          pubkey,
        ),
      ),
    fetchProfiles: (
      pubkeys: ReadonlyArray<D.Pubkey>,
    ): FetchMany<ProfileFetchEntry> =>
      fetchEntries(pubkeys).pipe(
        Del.inspectPlainOperation(
          ctx.inspector,
          "profiles.fetchProfiles",
          pubkeys,
        ),
      ),
    discoverActiveProfiles: (
      o: DiscoverActiveProfilesOptions = {},
    ): FetchMany<DiscoveredProfile> =>
      Effect.gen(function* () {
        const relays = yield* readRelays();
        const act = yield* Del.fetchPlainEvents(ctx.transport, relays, {
          kinds: [...(o.activityKinds ?? [0, 1, 6, 7, 9735, 30315])],
          limit: o.authorScanLimit ?? 64,
          since: (yield* I.nowSeconds) - (o.activeWindowSeconds ?? 45 * 86_400),
        });
        const active = new Map<D.Pubkey, D.UnixSeconds>();
        for (const e of act)
          if (!active.has(e.pubkey)) active.set(e.pubkey, e.created_at);
        if (active.size === 0) return { result: [], eventIds: [] };
        const evs = (yield* Effect.forEach(
          I.chunkAuthors([...active.keys()]),
          (authors) =>
            Del.fetchPlainEvents(ctx.transport, relays, {
              authors,
              kinds: [PROFILE_KIND],
              limit: authors.length * 2,
            }),
          { concurrency: 4 },
        )).flat();
        const result: Array<DiscoveredProfile> = [];
        const eventIds: Array<D.EventId> = [];
        for (const [pubkey, lastActiveAt] of active) {
          const picked = pickNewest(
            evs.filter((e) => e.pubkey === pubkey),
            PROFILE_KIND,
            decodeProfileEvent,
          );
          if (!picked) continue;
          result.push(
            new DiscoveredProfile({
              pubkey,
              lastActiveAt,
              metadata: picked.fact.metadata,
            }),
          );
          eventIds.push(picked.eventId);
        }
        return { result, eventIds };
      }).pipe(
        Del.inspectPlainOperation(
          ctx.inspector,
          "profiles.discoverActiveProfiles",
          o,
        ),
      ),
    searchProfiles: (
      query: string,
      o: SearchProfilesOptions = {},
    ): FetchMany<ProfileSearchHit> =>
      Effect.gen(function* () {
        const custom = [...new Set(o.searchRelays ?? [])];
        const relays = custom.length > 0 ? custom : yield* readRelays();
        const limit = o.limit ?? PROFILE_SEARCH_DEFAULT_LIMIT;
        const trimmed = query.trim();
        if (!trimmed) return { result: [], eventIds: [] };
        const filters = [trimmed, prefixSearchQuery(trimmed)]
          .filter((s): s is string => s !== undefined)
          .map(
            (search): NostrFilter => ({
              kinds: [PROFILE_KIND],
              search,
              limit: limit * PROFILE_SEARCH_OVERFETCH_FACTOR,
            }),
          );
        const col = createProfileSearchCollector(trimmed, {
          preferredDomains: o.preferredDomains ?? [],
        });
        const failures: Array<D.RelayRejection> = [];
        let answered = 0;
        yield* Effect.forEach(
          relays.flatMap((r) => filters.map((f) => [r, f] as const)),
          ([relay, filter]) =>
            ctx.transport.fetch(relay, filter).pipe(
              Effect.tap((evs) =>
                Effect.sync(() => {
                  answered++;
                  col.add(relay, evs);
                  o.onHits?.(col.top(limit).map(({ hit }) => hit));
                }),
              ),
              Effect.catch((f) =>
                Effect.sync(
                  () =>
                    void failures.push(
                      new D.RelayRejection({
                        relay: f.relay,
                        detail: f.detail,
                      }),
                    ),
                ),
              ),
            ),
          { concurrency: "unbounded", discard: true },
        ).pipe(Effect.timeoutOption(o.deadline ?? PROFILE_SEARCH_DEADLINE));
        if (answered === 0)
          return yield* new D.AllRelaysUnreachable({ failures });
        const kept = col.top(limit);
        return {
          result: kept.map(({ hit }) => hit),
          eventIds: kept.map(({ eventId }) => eventId),
        };
      }).pipe(
        Del.inspectPlainOperation(ctx.inspector, "profiles.searchProfiles", {
          query,
          limit: o.limit,
          searchRelays: o.searchRelays,
        }),
      ),
  } as const;
});
export class Profiles extends Context.Service<Profiles>()("linkstr/Profiles", {
  make: makeProfiles,
}) {
  static readonly layer = Layer.effect(this, this.make);
}
export class ProfileWatch extends Context.Service<ProfileWatch>()(
  "linkstr/ProfileWatch",
  {
    make: Effect.gen(function* () {
      const [transport, relayPolicy, inspector] = [
        yield* NostrTransport,
        yield* RelayPolicy,
        yield* Inspector.orNoop,
      ];
      return {
        watch: (pubkeys: ReadonlyArray<D.Pubkey>, o?: ProfileWatchOptions) =>
          Del.watchPlainAuthors<ProfileWatchEvent, ProfileDropReason>({
            transport,
            relayPolicy,
            inspector,
            pubkeys,
            filters: profileFilters,
            resubscribeDelay: o?.resubscribeDelay,
            slotKey: (e) => `${e.pubkey}:${e.kind}`,
            knownUpdatedAt: (e) => o?.knownUpdatedAt?.(e.pubkey, e.kind),
            preCheck: (e) =>
              e.kind === PROFILE_KIND
                ? null
                : e.kind === STATUS_KIND
                  ? I.firstTagValue(e.tags, "d") === STATUS_D_GENERAL
                    ? null
                    : "other-d-tag"
                  : "unsupported-kind",
            decode: (e) =>
              e.kind === PROFILE_KIND
                ? Effect.succeed(decodeProfileEvent(e))
                : Effect.map(I.nowSeconds, (now) => decodeStatusEvent(e, now)),
            makeDrop: (eventId, reason) =>
              new ProfileEventDropped({ eventId, reason }),
          }),
      } as const;
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}

// --- Listings ---
export const SHARED_LISTING_MARKER_PREFIX = I.SHARED_LISTING_MARKER_PREFIX;
export const LISTINGS_KIND = 34133;
export const LISTINGS_D_TAG = "listings";
export const LISTINGS_VALUE = "listings";
export const LISTINGS_SLOT_TAG = "slot";
const LISTINGS_PART_TAG = "part";
export const LISTINGS_CHUNKS_TAG = "chunks";
export const LISTINGS_MAX_EVENT_BYTES = 60_000;
export const LISTING_UNIT_MAX_LENGTH = 40;
export const LISTING_SAT_CURRENCY = "SAT";
export const LISTING_TITLE_MAX_LENGTH = 120;
export const LISTING_DESCRIPTION_MAX_LENGTH = 500;
export const ListingReach = S.Literal("network");
export type ListingReach = typeof ListingReach.Type;
export const ListingSide = S.Literals(["offer", "want"]);
export type ListingSide = typeof ListingSide.Type;
export const ListingUnit = I.NonEmptyTrimmed.check(
  S.isMaxLength(LISTING_UNIT_MAX_LENGTH),
);
export type ListingUnit = typeof ListingUnit.Type;
export const CashIntent = S.Literals(["offer", "want"]);
export type CashIntent = typeof CashIntent.Type;
export const ProxyPaymentCurrency = S.String.check(S.isPattern(/^[A-Z]{3}$/));
export type ProxyPaymentCurrency = typeof ProxyPaymentCurrency.Type;
export const ListingAmount = S.String.check(
  S.isPattern(/^\d{1,12}(\.\d{1,2})?$/),
).pipe(S.brand("ListingAmount"));
export type ListingAmount = typeof ListingAmount.Type;
export const ListingCurrency = S.String.check(S.isPattern(/^[A-Z]{3}$/)).pipe(
  S.brand("ListingCurrency"),
);
export type ListingCurrency = typeof ListingCurrency.Type;
export const ListingDescription = I.NonEmptyTrimmed.check(
  S.isMaxLength(LISTING_DESCRIPTION_MAX_LENGTH),
);
export type ListingDescription = typeof ListingDescription.Type;
const optionalTolerant = <T extends S.Top>(schema: T) =>
  S.optionalKey(schema.pipe(S.catchDecoding(() => Effect.succeedNone)));
export class Listing extends S.Class<Listing>("Listing")({
  id: I.NonEmptyTrimmed.check(S.isMaxLength(64)),
  side: ListingSide,
  title: I.NonEmptyTrimmed.check(S.isMaxLength(LISTING_TITLE_MAX_LENGTH)),
  amount: ListingAmount,
  currency: ListingCurrency,
  unit: ListingUnit,
  priceByAgreement: S.optionalKey(S.Literal(true)),
  description: optionalTolerant(ListingDescription),
  image: optionalTolerant(PrivateImage),
  reach: optionalTolerant(ListingReach),
}) {}
export type ListingPriceKind = "amount" | "free" | "by-agreement";
export const listingPriceKind = ({
  amount,
  priceByAgreement,
}: Pick<Listing, "amount" | "priceByAgreement">): ListingPriceKind =>
  Number(amount) > 0
    ? "amount"
    : priceByAgreement === true
      ? "by-agreement"
      : "free";
export class SharedListing extends S.Class<SharedListing>("SharedListing")({
  author: D.Pubkey,
  listing: Listing,
}) {}
export class ListingsDocument extends S.Class<ListingsDocument>(
  "ListingsDocument",
)({
  cash: S.NullOr(CashIntent).pipe(
    S.withDecodingDefaultType(Effect.succeed(null)),
    S.withConstructorDefault(Effect.succeed(null)),
  ),
  listings: S.Array(Listing).pipe(
    S.withDecodingDefaultType(Effect.succeed([])),
    S.withConstructorDefault(Effect.succeed([])),
  ),
  passedOn: optionalTolerant(S.Array(SharedListing)),
  proxyPaymentCurrencies: optionalTolerant(S.Array(ProxyPaymentCurrency)),
}) {}
export const emptyListingsDocument = new ListingsDocument({});
export const isEmptyListingsDocument = (doc: ListingsDocument): boolean =>
  doc.cash === null &&
  doc.listings.length === 0 &&
  (doc.passedOn ?? []).length === 0 &&
  (doc.proxyPaymentCurrencies ?? []).length === 0;
export class ListingsAudience extends S.Class<ListingsAudience>(
  "ListingsAudience",
)({ listings: S.Array(Listing), recipients: S.Array(D.Pubkey) }) {}
export class ListingsDraft extends S.Class<ListingsDraft>("ListingsDraft")({
  document: ListingsDocument,
  recipients: S.Array(D.Pubkey),
  audiences: S.Array(ListingsAudience).pipe(
    S.withDecodingDefaultType(Effect.succeed([])),
    S.withConstructorDefault(Effect.succeed([])),
  ),
}) {}
export class ListingsUpdated extends S.TaggedClass<ListingsUpdated>()(
  "ListingsUpdated",
  {
    pubkey: D.Pubkey,
    document: ListingsDocument,
    reachesReader: S.Boolean,
    updatedAt: D.UnixSeconds,
  },
) {}
export const ListingsDropReason = S.Literals([
  "malformed-event",
  "invalid-signature",
  "unwatched-author",
  "unsupported-kind",
  "other-d-tag",
  "malformed-chunk",
  "other-chunk",
  "undecryptable",
  "malformed-document",
  "stale",
]);
export type ListingsDropReason = typeof ListingsDropReason.Type;
export class ListingsEventDropped extends S.TaggedClass<ListingsEventDropped>()(
  "ListingsEventDropped",
  { eventId: S.NullOr(D.EventId), reason: ListingsDropReason },
) {}

// --- Shared listing chat messages ---
export interface SharedListingMessage {
  readonly note: string;
  readonly shared: SharedListing;
}
const SharedListingMarker = S.StringFromBase64Url.pipe(
  S.decodeTo(S.fromJsonString(SharedListing)),
);
const encodeMarker = S.encodeSync(SharedListingMarker);
const decodeMarker = S.decodeUnknownOption(SharedListingMarker);
const authorLine = (author: D.Pubkey) => `nostr:${D.encodeNpub(author)}`;
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
export const sharedListingMessageText = (
  shared: SharedListing,
  note: string,
): string => {
  const { listing } = shared;
  const kind = listingPriceKind(listing);
  const price =
    kind === "free"
      ? "free"
      : kind === "by-agreement"
        ? "price by agreement"
        : `${listing.amount} ${listing.currency === LISTING_SAT_CURRENCY ? "sat" : listing.currency}`;
  const block = [
    `${oneLine(listing.title)} · ${price} ${oneLine(listing.unit)}`,
    authorLine(shared.author),
    `${I.SHARED_LISTING_MARKER_PREFIX}${encodeMarker(shared)}`,
  ].join("\n");
  const trimmed = note.trim();
  return trimmed ? `${trimmed}\n\n${block}` : block;
};
export const parseSharedListingMessage = (
  text: string,
): SharedListingMessage | null => {
  const lines = text.trimEnd().split("\n");
  const marker = lines.at(-1) ?? "";
  if (lines.length < 3 || !marker.startsWith(I.SHARED_LISTING_MARKER_PREFIX))
    return null;
  const shared = Option.getOrNull(
    decodeMarker(marker.slice(I.SHARED_LISTING_MARKER_PREFIX.length)),
  );
  return shared === null || lines.at(-2) !== authorLine(shared.author)
    ? null
    : { note: lines.slice(0, -3).join("\n").trim(), shared };
};

// --- Codec ---
const SLOT_ID_PREFIX = new TextEncoder().encode("linky/listings/slot/v1:");
const SIGNED_OVERHEAD = 500;
const CHUNK_D_TAG = new RegExp(`^${LISTINGS_D_TAG}(?::([1-9][0-9]{0,3}))?$`);
const CHUNK_COUNT = /^[1-9][0-9]{0,3}$/;
export const listingsSlotId = (conversationKey: Uint8Array): string => {
  const buf = new Uint8Array(SLOT_ID_PREFIX.length + conversationKey.length);
  buf.set(SLOT_ID_PREFIX);
  buf.set(conversationKey, SLOT_ID_PREFIX.length);
  return bytesToHex(sha256(buf)).slice(0, 32);
};
export const listingsChunkOf = (slotId: string, chunks: number): number =>
  Number.parseInt(slotId.slice(0, 8), 16) % chunks;
const DocumentJson = S.fromJsonString(ListingsDocument);
const decodeDocument = S.decodeUnknownOption(DocumentJson);
const encodeDocument = S.encodeSync(DocumentJson);
const PartListings = S.fromJsonString(S.Array(Listing));
const encodePart = S.encodeSync(PartListings);
const decodePart = S.decodeUnknownOption(PartListings);
const PartKeys = S.fromJsonString(S.Array(S.Tuple([S.Int, S.String])));
const encodePartKeys = S.encodeSync(PartKeys);
const decodePartKeys = S.decodeUnknownOption(PartKeys);
const chunkTemplates = (
  slots: ReadonlyArray<I.NostrTags[number]>,
  parts: I.NostrTags,
  content: string,
  chunks: number,
): Array<I.PlainEventTemplate> =>
  Array.from({ length: chunks }, (_, chunk) => ({
    kind: LISTINGS_KIND,
    tags: [
      ["d", chunk === 0 ? LISTINGS_D_TAG : `${LISTINGS_D_TAG}:${chunk}`],
      ["linky", LISTINGS_VALUE],
      ...(chunks > 1 ? [[LISTINGS_CHUNKS_TAG, String(chunks)]] : []),
      ...parts,
      ...slots.filter((s) => listingsChunkOf(s[1] ?? "", chunks) === chunk),
    ],
    content,
  }));
const lightestSplitSlotsBytes = (slots: I.NostrTags): number => {
  const sized = slots.map((s) => ({
    id: s[1] ?? "",
    bytes: JSON.stringify(s).length + 1,
  }));
  let lightest = 0;
  for (let chunks = 1; chunks <= sized.length; chunks++) {
    const loads = Array.from({ length: chunks }, () => 0);
    for (const { id, bytes } of sized)
      loads[listingsChunkOf(id, chunks)] += bytes;
    const fullest = Math.max(...loads);
    if (chunks === 1 || fullest < lightest) lightest = fullest;
  }
  return lightest;
};
const withinBudget = (
  doc: ListingsDocument,
  reservedBytes: number,
  contentKey: Uint8Array,
): ListingsDocument => {
  const passedOn = doc.passedOn ?? [];
  const keeping = (count: number) =>
    new ListingsDocument({ ...doc, passedOn: passedOn.slice(0, count) });
  const fits = (count: number) => {
    try {
      return (
        encrypt(encodeDocument(keeping(count)), contentKey).length +
          reservedBytes +
          SIGNED_OVERHEAD <=
        LISTINGS_MAX_EVENT_BYTES
      );
    } catch {
      return false;
    }
  };
  if (passedOn.length === 0 || fits(passedOn.length)) return doc;
  let [low, high] = [0, passedOn.length - 1];
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(mid)) low = mid;
    else high = mid - 1;
  }
  return low === 0
    ? new ListingsDocument(Struct.omit(doc, ["passedOn"]))
    : keeping(low);
};
const encodeListingsEvents = (
  draft: ListingsDraft,
  secretKey: D.NostrSecretKey,
): Array<I.PlainEventTemplate> => {
  const contentKey = randomBytes(32);
  const contentKeyHex = bytesToHex(contentKey);
  const audiences = draft.audiences.filter(
    (a) => a.listings.length > 0 && a.recipients.length > 0,
  );
  const partKeys = audiences.map(() => bytesToHex(randomBytes(32)));
  const parts: I.NostrTags = audiences.map((a, i) => [
    LISTINGS_PART_TAG,
    encrypt(encodePart(a.listings), hexToBytes(partKeys[i] ?? "")),
  ]);
  const recipients = [...new Set(draft.recipients)];
  const readable = recipients.map((r) =>
    encodePartKeys(
      audiences.flatMap((a, i) =>
        a.recipients.includes(r) ? [[i, partKeys[i] ?? ""] as const] : [],
      ),
    ),
  );
  const padLen = Math.max(0, ...readable.map((j) => j.length));
  const slots: I.NostrTags = recipients.map((r, i) => {
    const key = nip44ConversationKey(secretKey, r);
    return [
      LISTINGS_SLOT_TAG,
      listingsSlotId(key),
      encrypt(contentKeyHex, key),
      ...(parts.length > 0
        ? [encrypt((readable[i] ?? "").padEnd(padLen), key)]
        : []),
    ];
  });
  const emptyTpl = chunkTemplates([], [], "", Math.max(2, slots.length)).at(-1);
  const reserved =
    JSON.stringify(emptyTpl).length +
    JSON.stringify(parts).length +
    Math.max(12_000, lightestSplitSlotsBytes(slots));
  const content = encrypt(
    encodeDocument(withinBudget(draft.document, reserved, contentKey)),
    contentKey,
  );
  const fits = (t: I.PlainEventTemplate) =>
    JSON.stringify(t).length + SIGNED_OVERHEAD <= LISTINGS_MAX_EVENT_BYTES;
  let templates = chunkTemplates(slots, parts, content, 1);
  for (let c = 2; c <= slots.length && !templates.every(fits); c++)
    templates = chunkTemplates(slots, parts, content, c);
  return templates;
};
const listingsFilters = (
  authors: ReadonlyArray<D.Pubkey>,
): Array<NostrFilter> =>
  I.chunkAuthors(authors).map((chunk) => ({
    kinds: [LISTINGS_KIND],
    authors: chunk,
  }));
const decodeListingsEvent = (
  event: I.SignedPlainEvent,
  secretKey: D.NostrSecretKey,
): Result.Result<
  { readonly document: ListingsDocument; readonly reachesReader: boolean },
  ListingsDropReason
> => {
  if (event.kind !== LISTINGS_KIND) return Result.fail("unsupported-kind");
  const match = CHUNK_D_TAG.exec(I.firstTagValue(event.tags, "d") ?? "");
  if (match === null) return Result.fail("other-d-tag");
  const count = I.firstTagValue(event.tags, LISTINGS_CHUNKS_TAG) ?? "1";
  const [chunk, chunks] = [Number(match[1] ?? "0"), Number(count)];
  if (!CHUNK_COUNT.test(count) || chunk >= chunks)
    return Result.fail("malformed-chunk");
  const key = nip44ConversationKey(secretKey, event.pubkey);
  const slotId = listingsSlotId(key);
  if (listingsChunkOf(slotId, chunks) !== chunk)
    return Result.fail("other-chunk");
  const slot = I.tagsNamed(event.tags, LISTINGS_SLOT_TAG).find(
    (t) => t[1] === slotId,
  );
  if (slot?.[2] === undefined)
    return Result.succeed({
      document: emptyListingsDocument,
      reachesReader: false,
    });
  const contentKeyHex = I.tryDecryptNip44(slot[2], key);
  if (contentKeyHex === null || !I.HEX_64.test(contentKeyHex))
    return Result.fail("undecryptable");
  const json = I.tryDecryptNip44(event.content, hexToBytes(contentKeyHex));
  if (json === null) return Result.fail("undecryptable");
  const doc = Option.getOrNull(decodeDocument(json));
  if (doc === null) return Result.fail("malformed-document");
  const extra: Array<Listing> = [];
  if (slot[3] !== undefined) {
    const keys = Option.getOrNull(
      decodePartKeys(I.tryDecryptNip44(slot[3], key) ?? ""),
    );
    const parts = I.tagsNamed(event.tags, LISTINGS_PART_TAG);
    for (const [idx, keyHex] of keys ?? []) {
      const part = parts[idx]?.[1];
      if (part === undefined || !I.HEX_64.test(keyHex)) continue;
      const partJson = I.tryDecryptNip44(part, hexToBytes(keyHex));
      if (partJson !== null)
        extra.push(...Option.getOrElse(decodePart(partJson), () => []));
    }
  }
  return Result.succeed({
    document:
      extra.length === 0
        ? doc
        : new ListingsDocument({
            ...doc,
            listings: [...doc.listings, ...extra],
          }),
    reachesReader: true,
  });
};
export interface ListingsWatchOptions {
  readonly resubscribeDelay?: Duration.Duration;
  readonly knownUpdatedAt?: (pubkey: D.Pubkey) => number | undefined;
}
export class Listings extends Context.Service<Listings>()("linkstr/Listings", {
  make: Effect.gen(function* () {
    const ctx = yield* Del.makeDeliveryContext;
    const publications = Semaphore.makeUnsafe(1);
    let publishedAt: D.UnixSeconds | undefined;
    return {
      publish: (
        draft: ListingsDraft,
      ): Effect.Effect<
        ReadonlyArray<D.PlainEventReceipt>,
        D.NoRelayAcceptedEvent
      > =>
        publications.withPermit(
          Effect.gen(function* () {
            const sentAt = yield* Del.replacementDate(publishedAt);
            publishedAt = sentAt;
            const result = yield* Effect.forEach(
              encodeListingsEvents(draft, ctx.identity.secretKey),
              (tpl) => Del.publishPlainEvent(ctx, tpl, sentAt),
              { concurrency: "unbounded" },
            );
            return { result, eventIds: result.map((r) => r.eventId) };
          }).pipe(
            Del.inspectPlainOperation(ctx.inspector, "listings.publish", {
              cash: draft.document.cash,
              listings: draft.document.listings.length,
              passedOn: draft.document.passedOn?.length ?? 0,
              audiences: draft.audiences.map((a) => ({
                listings: a.listings.length,
                recipients: a.recipients.length,
              })),
              recipients: draft.recipients.length,
            }),
          ),
        ),
      watch: (pubkeys: ReadonlyArray<D.Pubkey>, o?: ListingsWatchOptions) =>
        Del.watchPlainAuthors<ListingsUpdated, ListingsDropReason>({
          ...ctx,
          pubkeys,
          filters: listingsFilters,
          resubscribeDelay: o?.resubscribeDelay,
          slotKey: (e) => e.pubkey,
          knownUpdatedAt: (e) => o?.knownUpdatedAt?.(e.pubkey),
          decode: (e) =>
            Effect.succeed(
              Result.map(
                decodeListingsEvent(e, ctx.identity.secretKey),
                (read) =>
                  new ListingsUpdated({
                    pubkey: e.pubkey,
                    ...read,
                    updatedAt: e.created_at,
                  }),
              ),
            ),
          makeDrop: (eventId, reason) =>
            new ListingsEventDropped({ eventId, reason }),
          redactFact: true,
        }),
    } as const;
  }),
}) {
  static readonly layer = Layer.effect(this, this.make);
}
