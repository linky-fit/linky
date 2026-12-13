import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, randomBytes } from "@noble/hashes/utils.js";
import {
  Context,
  Duration as Dur,
  Effect as E,
  Filter,
  Layer,
  Option as O,
  Predicate as P,
  Result as R,
  Schema as S,
  Semaphore,
  Stream,
  Struct,
} from "effect";
import type { Event as NTEv, Filter as NostrFilter } from "nostr-tools";
import { encrypt } from "nostr-tools/nip44";
import { Inspector } from "./diagnostics";
import * as D from "./domain";
import * as Del from "./internal/delivery";
import * as I from "./internal/plainEvent";
import { nip44ConversationKey } from "./internal/secp256k1";
import { NostrTransport, RelayPolicy } from "./services";
import { PrivateImage } from "./wraps";

type FetchMany<T> = E.Effect<
  ReadonlyArray<T>,
  D.AllRelaysUnreachable | D.NoReadRelaysConfigured
>;
const [Opt, Null, Arr, Pk, Sec] = [
  S.optional,
  S.NullOr,
  S.Array,
  D.Pubkey,
  D.UnixSeconds,
];
const defArr = <T extends S.Top>(s: T) =>
  Arr(s).pipe(
    S.withDecodingDefaultType(E.succeed([])),
    S.withConstructorDefault(E.succeed([])),
  );
const reqRelays = (rs: ReadonlyArray<D.RelayUrl>) =>
  rs.length === 0 ? new D.NoReadRelaysConfigured() : E.succeed(rs);
const jsonCodec = <A, T>(s: S.Codec<A, T>) => {
  const j = S.fromJsonString(s);
  return [S.encodeSync(j), S.decodeUnknownOption(j)] as const;
};
const watchVerified = <A>(
  ctx: Del.DeliveryContext,
  relays: ReadonlyArray<D.RelayUrl>,
  filter: NostrFilter,
  delay: Dur.Duration | undefined,
  decode: (e: I.SignedPlainEvent) => A | null,
) =>
  E.gen(function* () {
    const raw = yield* Del.openWatchQueue(
      ctx.transport,
      yield* reqRelays(relays),
      [[filter]],
      delay,
    );
    return Stream.fromQueue(raw).pipe(
      Stream.filterMap(
        Filter.fromPredicateOption((r: unknown) => {
          const v = I.decodeVerifiedPlainEvent(r);
          return R.isFailure(v)
            ? O.none<A>()
            : O.fromNullishOr(decode(v.success));
        }),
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
  tags: defArr(
    Arr(S.String).check(
      S.makeFilter((t: ReadonlyArray<string>) => t[0] !== "d", {
        expected: "a tag other than d",
      }),
    ),
  ),
  content: S.String,
}) {}
export class AppDataQuery extends S.Class<AppDataQuery>("AppDataQuery")({
  authors: Opt(Arr(Pk)),
  identifiers: Opt(Arr(AppDataIdentifier)),
  taggedPubkeys: Opt(Arr(Pk)),
  since: Opt(Sec),
}) {}
export class AppDataEvent extends S.Class<AppDataEvent>("AppDataEvent")({
  eventId: D.EventId,
  author: Pk,
  identifier: AppDataIdentifier,
  tags: I.NostrTags,
  content: S.String,
  createdAt: Sec,
  event: I.SignedPlainEvent,
}) {}
export interface AppDataWatchOptions {
  readonly resubscribeDelay?: Dur.Duration;
}
const decId = S.decodeUnknownOption(AppDataIdentifier);
const appDataFilter = (q: AppDataQuery): NostrFilter => ({
  kinds: [APP_DATA_KIND],
  ...(q.authors ? { authors: [...q.authors] } : {}),
  ...(q.identifiers ? { "#d": [...q.identifiers] } : {}),
  ...(q.taggedPubkeys ? { "#p": [...q.taggedPubkeys] } : {}),
  ...(q.since !== undefined ? { since: q.since } : {}),
});
const decAppData = (e: I.SignedPlainEvent): AppDataEvent | null => {
  if (e.kind !== APP_DATA_KIND) return null;
  const identifier = O.getOrNull(decId(I.firstTagValue(e.tags, "d")));
  return identifier
    ? new AppDataEvent({
        eventId: e.id,
        author: e.pubkey,
        identifier,
        tags: e.tags,
        content: e.content,
        createdAt: e.created_at,
        event: e,
      })
    : null;
};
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
const makeAppData = E.map(Del.makeDeliveryContext, (ctx) => {
  const locks = new Map<AppDataIdentifier, Semaphore.Semaphore>();
  const publishedAt = new Map<AppDataIdentifier, D.UnixSeconds>();
  const lockOf = (id: AppDataIdentifier) => {
    let s = locks.get(id);
    if (!s) locks.set(id, (s = Semaphore.makeUnsafe(1)));
    return s;
  };
  return {
    publish: (d: AppDataDraft) =>
      lockOf(d.identifier).withPermit(
        E.suspend(() =>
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
          E.tap((r) =>
            E.sync(() => void publishedAt.set(d.identifier, r.sentAt)),
          ),
        ),
      ),
    fetch: (q: AppDataQuery): FetchMany<AppDataEvent> =>
      E.gen(function* () {
        const rs = yield* reqRelays(ctx.relayPolicy.readRelays);
        const { events } = yield* Del.fetchRawEvents(
          ctx.transport,
          rs,
          appDataFilter(q),
          { perRelayTimeout: Dur.seconds(5) },
        );
        const newest = new Map<string, AppDataEvent>();
        for (const e of Del.toPlainEvents(events)) {
          const d = decAppData(e);
          if (d && matchesQ(d, q) && !newest.has(slotOf(d)))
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
          if (
            !e ||
            !matchesQ(e, q) ||
            e.createdAt <= (seen.get(slotOf(e)) ?? -1)
          )
            return null;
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
  pubkey: Pk,
  muted: S.Boolean,
  at: Sec,
}) {}
export class FetchedMuteList extends S.Class<FetchedMuteList>(
  "FetchedMuteList",
)({
  eventId: D.EventId,
  pubkeys: Arr(Pk),
  changes: Arr(MuteListChange),
  createdAt: Sec,
}) {}
export interface PublishMuteListOptions {
  readonly changes?: ReadonlyArray<MuteListChange>;
  readonly replaces?: D.UnixSeconds;
}
export interface MuteListWatchOptions {
  readonly resubscribeDelay?: Dur.Duration;
}
const decChangeTags = I.jsonDecoder(Arr(Arr(S.String)));
const decChanges = (content: string, key: Uint8Array) => {
  const pt = content ? I.tryDecryptNip44(content, key) : null;
  const tags = pt === null ? [] : O.getOrElse(decChangeTags(pt), () => []);
  return tags.flatMap(([k, pk, at]) => {
    const s = Number(at);
    return (k === "muted" || k === "unmuted") &&
      pk &&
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
const makeMuteList = E.map(Del.makeDeliveryContext, (ctx) => {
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
    ) => {
      const ch = o.changes ?? [];
      const rows = ch.map((c) => [
        c.muted ? "muted" : "unmuted",
        c.pubkey,
        String(c.at),
      ]);
      const content =
        ch.length === 0 ? "" : encrypt(JSON.stringify(rows), ownKey);
      return Del.deliverAndInspectPlain(
        ctx,
        "muteList.publish",
        pubkeys,
        { kind: MUTE_LIST_KIND, tags: pubkeys.map((p) => ["p", p]), content },
        o.replaces,
      );
    },
    fetchOwnMuteList: () =>
      E.gen(function* () {
        const { events, failures } = yield* Del.fetchRawEvents(
          ctx.transport,
          yield* reqRelays(allRelays()),
          filter,
          { perRelayTimeout: Dur.seconds(4) },
        );
        const newest = Del.toPlainEvents(events).find(isOwn);
        if (!newest && failures.length > 0)
          return yield* new D.SomeRelaysUnanswered({ failures });
        return newest
          ? { result: decode(newest), eventIds: [newest.id] }
          : { result: null, eventIds: [] };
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
const [RELAY_LIST_KIND, DM_RELAY_LIST_KIND] = [10002, 10050];
export class RelayListEntry extends S.Class<RelayListEntry>("RelayListEntry")({
  relay: D.RelayUrl,
  marker: Null(S.Literals(["read", "write"])),
}) {}
export class RelayListsDraft extends S.Class<RelayListsDraft>(
  "RelayListsDraft",
)({ relays: Arr(RelayListEntry), dmRelays: Arr(D.RelayUrl) }) {}
export class RelayListsReceipt extends S.Class<RelayListsReceipt>(
  "RelayListsReceipt",
)({ relayList: D.PlainEventReceipt, dmRelayList: D.PlainEventReceipt }) {}
export class FetchedRelayLists extends S.Class<FetchedRelayLists>(
  "FetchedRelayLists",
)({
  relays: Null(Arr(RelayListEntry)),
  relaysUpdatedAt: Null(Sec),
  dmRelays: Null(Arr(D.RelayUrl)),
  dmRelaysUpdatedAt: Null(Sec),
}) {}
const isRelay = S.is(D.RelayUrl);
const isMarker = (v: string): v is "read" | "write" =>
  v === "read" || v === "write";
const makeRelayLists = E.map(Del.makeDeliveryContext, (ctx) => ({
  publishRelayLists: (d: RelayListsDraft) =>
    E.gen(function* () {
      const rlTags = d.relays.map((e) =>
        e.marker ? ["r", e.relay, e.marker] : ["r", e.relay],
      );
      const send = (kind: number, tags: Array<Array<string>>) =>
        E.result(Del.deliverPlainEvent(ctx, { kind, tags, content: "" }));
      const [rl, dm] = yield* E.all(
        [
          send(RELAY_LIST_KIND, rlTags),
          send(
            DM_RELAY_LIST_KIND,
            d.dmRelays.map((r) => ["relay", r]),
          ),
        ],
        { concurrency: "unbounded" },
      );
      if (R.isFailure(rl)) return yield* rl.failure;
      if (R.isFailure(dm)) return yield* dm.failure;
      return {
        result: new RelayListsReceipt({
          relayList: rl.success,
          dmRelayList: dm.success,
        }),
        eventIds: [rl.success.eventId, dm.success.eventId],
      };
    }).pipe(Del.inspectPlainOperation(ctx.inspector, "relayLists.publish", d)),
  fetchOwnRelayLists: () =>
    E.gen(function* () {
      const f = {
        kinds: [RELAY_LIST_KIND, DM_RELAY_LIST_KIND],
        authors: [ctx.identity.pubkey],
      };
      const evs = yield* Del.fetchPlainEvents(
        ctx.transport,
        yield* reqRelays(ctx.relayPolicy.readRelays),
        f,
        { perRelayTimeout: Dur.seconds(8) },
      );
      const own = evs.filter((e) => e.pubkey === ctx.identity.pubkey);
      const rl = own.find((e) => e.kind === RELAY_LIST_KIND) ?? null;
      const dm = own.find((e) => e.kind === DM_RELAY_LIST_KIND) ?? null;
      const relays = rl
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
        : null;
      const result = new FetchedRelayLists({
        relays,
        relaysUpdatedAt: rl?.created_at ?? null,
        dmRelays: dm ? I.tagValues(dm.tags, "relay").filter(isRelay) : null,
        dmRelaysUpdatedAt: dm?.created_at ?? null,
      });
      return { result, eventIds: [rl, dm].flatMap((e) => (e ? [e.id] : [])) };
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
const [PROFILE_KIND, STATUS_KIND, STATUS_D_GENERAL] = [0, 30315, "general"];
export const PROFILE_SEARCH_DEFAULT_LIMIT = 6;
export const PROFILE_SEARCH_OVERFETCH_FACTOR = 4;
export const PROFILE_SEARCH_DEADLINE: Dur.Input = "2500 millis";
export class ProfileMetadata extends S.Class<ProfileMetadata>(
  "ProfileMetadata",
)({
  name: Opt(S.String),
  displayName: Opt(S.String),
  picture: Opt(S.String),
  lud16: Opt(S.String),
  lud06: Opt(S.String),
  nip05: Opt(S.String),
  about: Opt(S.String),
  extraFields: Opt(S.Record(S.String, S.Unknown)),
}) {}
export class StatusDraft extends S.Class<StatusDraft>("StatusDraft")({
  content: S.String,
  expiresAt: Opt(Sec),
}) {}
export class ProfileUpdated extends S.TaggedClass<ProfileUpdated>()(
  "ProfileUpdated",
  { pubkey: Pk, metadata: ProfileMetadata, updatedAt: Sec },
) {}
export class StatusUpdated extends S.TaggedClass<StatusUpdated>()(
  "StatusUpdated",
  { pubkey: Pk, content: S.String, expiresAt: Null(Sec), updatedAt: Sec },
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
  { eventId: Null(D.EventId), reason: ProfileDropReason },
) {}
export class ProfileFetchResult extends S.Class<ProfileFetchResult>(
  "ProfileFetchResult",
)({ profile: Null(ProfileUpdated), status: Null(StatusUpdated) }) {}
export class ProfileFetchEntry extends S.Class<ProfileFetchEntry>(
  "ProfileFetchEntry",
)({ pubkey: Pk, profile: Null(ProfileUpdated), status: Null(StatusUpdated) }) {}
export class DiscoveredProfile extends S.Class<DiscoveredProfile>(
  "DiscoveredProfile",
)({ pubkey: Pk, lastActiveAt: Sec, metadata: ProfileMetadata }) {}
export class ProfileSearchHit extends S.Class<ProfileSearchHit>(
  "ProfileSearchHit",
)({ pubkey: Pk, metadata: ProfileMetadata, updatedAt: Sec }) {}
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
  readonly deadline?: Dur.Input;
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
  readonly resubscribeDelay?: Dur.Duration;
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
const decodeProfileMetadata = (raw: string): ProfileMetadata | null => {
  try {
    const w: unknown = JSON.parse(raw);
    if (!P.isObject(w) || Array.isArray(w)) return null;
    const extra = Object.entries(w).filter(([k]) => !KNOWN_KEYS.has(k));
    return new ProfileMetadata({
      name: str(w["name"]),
      displayName: str(w["display_name"]) ?? str(w["displayName"]),
      picture: str(w["picture"]) ?? str(w["image"]),
      lud16: str(w["lud16"]),
      lud06: str(w["lud06"]),
      nip05: str(w["nip05"]),
      about: str(w["about"]),
      ...(extra.length ? { extraFields: Object.fromEntries(extra) } : {}),
    });
  } catch {
    return null;
  }
};
const encodeProfileContent = (m: ProfileMetadata) =>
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
): R.Result<ProfileUpdated, ProfileDropReason> => {
  const metadata = decodeProfileMetadata(e.content);
  return metadata
    ? R.succeed(
        new ProfileUpdated({
          pubkey: e.pubkey,
          metadata,
          updatedAt: e.created_at,
        }),
      )
    : R.fail("malformed-profile");
};
const decodeStatusEvent = (
  e: I.SignedPlainEvent,
  now: D.UnixSeconds,
): R.Result<StatusUpdated, ProfileDropReason> => {
  if (I.firstTagValue(e.tags, "d") !== STATUS_D_GENERAL)
    return R.fail("other-d-tag");
  const exp = I.firstTagValue(e.tags, "expiration");
  const n = exp === null ? null : Number.parseInt(exp, 10);
  const expiresAt = n !== null && D.isUnixSeconds(n) ? n : null;
  return expiresAt !== null && expiresAt <= now
    ? R.fail("expired")
    : R.succeed(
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
  const [needle, tokens, domains] = [
    fold(query),
    searchTokens(query),
    (o.preferredDomains ?? []).map((d) => `@${d.toLowerCase()}`),
  ];
  return {
    add: (relay: D.RelayUrl, raws: ReadonlyArray<NTEv>): void => {
      const pos = new Map<D.Pubkey, number>();
      for (const raw of raws) {
        const d = I.decodeVerifiedPlainEvent(raw);
        if (R.isFailure(d) || d.success.kind !== PROFILE_KIND) continue;
        const e = d.success;
        const p = pos.get(e.pubkey) ?? pos.size;
        pos.set(e.pubkey, p);
        const cur = byAuthor.get(e.pubkey);
        if (!cur) {
          byAuthor.set(e.pubkey, {
            newest: e,
            meta: decodeProfileMetadata(e.content),
            pos: p,
            relays: new Set([relay]),
          });
          continue;
        }
        cur.relays.add(relay);
        cur.pos = Math.min(cur.pos, p);
        if (e.created_at > cur.newest.created_at) {
          cur.newest = e;
          cur.meta = decodeProfileMetadata(e.content);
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
        scored.push({
          score,
          ranked: {
            eventId: c.newest.id,
            hit: new ProfileSearchHit({
              pubkey,
              metadata: m,
              updatedAt: c.newest.created_at,
            }),
          },
        });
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
  decode: (e: I.SignedPlainEvent) => R.Result<A, unknown>,
) => {
  for (const e of evs) {
    if (e.kind !== kind) continue;
    const d = decode(e);
    if (R.isSuccess(d)) return { fact: d.success, eventId: e.id };
  }
  return null;
};
const makeProfiles = E.gen(function* () {
  const ctx = yield* Del.makeDeliveryContext;
  const readRelays = () => reqRelays(ctx.relayPolicy.readRelays);
  const fetchEntries = (
    pubkeys: ReadonlyArray<D.Pubkey>,
    requiredKinds: ReadonlyArray<number> = [],
  ) =>
    E.gen(function* () {
      const relays = yield* readRelays();
      const authors = [...new Set(pubkeys)];
      if (authors.length === 0)
        return {
          result: new Array<ProfileFetchEntry>(),
          eventIds: new Array<D.EventId>(),
        };
      const filters = profileFilters(authors);
      const outs = yield* E.forEach(
        filters,
        (f) => E.result(Del.fetchPlainEvents(ctx.transport, relays, f)),
        { concurrency: 4 },
      );
      const ok = outs.filter(R.isSuccess);
      const firstFail = outs.find(R.isFailure);
      if (ok.length === 0 && firstFail) return yield* E.fail(firstFail.failure);
      const reqFail = outs.find(
        (o, i) =>
          R.isFailure(o) &&
          filters[i]?.kinds?.some((k) => requiredKinds.includes(k)),
      );
      if (reqFail && R.isFailure(reqFail))
        return yield* E.fail(reqFail.failure);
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
    publishStatus: (d: StatusDraft) => {
      const tags = [
        ["d", STATUS_D_GENERAL],
        ...(d.expiresAt !== undefined
          ? [["expiration", String(d.expiresAt)]]
          : []),
      ];
      return Del.deliverAndInspectPlain(ctx, "profiles.publishStatus", d, {
        kind: STATUS_KIND,
        tags,
        content: d.content,
      });
    },
    republishOwnProfile: () =>
      E.gen(function* () {
        const { readRelays: rr, writeRelays: wr } = ctx.relayPolicy;
        const pk = ctx.identity.pubkey;
        const f = { kinds: [PROFILE_KIND], authors: [pk] };
        const ask = (relay: D.RelayUrl) =>
          Del.fetchPlainEvents(ctx.transport, [relay], f).pipe(
            E.map((evs) => ({
              relay,
              held:
                evs.find((e) => e.kind === PROFILE_KIND && e.pubkey === pk) ??
                null,
            })),
            E.option,
          );
        const answers = (yield* E.forEach([...new Set([...rr, ...wr])], ask, {
          concurrency: "unbounded",
        })).flatMap(O.toArray);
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
      E.map(
        fetchEntries(
          [pubkey],
          o.requireStatusAnswer ? [PROFILE_KIND, STATUS_KIND] : [PROFILE_KIND],
        ),
        ({ result: [r], eventIds }) => ({
          result: new ProfileFetchResult({
            profile: r?.profile ?? null,
            status: r?.status ?? null,
          }),
          eventIds,
        }),
      ).pipe(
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
      E.gen(function* () {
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
        const evs = (yield* E.forEach(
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
      E.gen(function* () {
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
        const pairs = relays.flatMap((r) =>
          filters.map((f) => [r, f] as const),
        );
        yield* E.forEach(
          pairs,
          ([relay, filter]) =>
            ctx.transport.fetch(relay, filter).pipe(
              E.tap((evs) =>
                E.sync(() => {
                  answered++;
                  col.add(relay, evs);
                  o.onHits?.(col.top(limit).map(({ hit }) => hit));
                }),
              ),
              E.catch((f) =>
                E.sync(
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
        ).pipe(E.timeoutOption(o.deadline ?? PROFILE_SEARCH_DEADLINE));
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
    make: E.gen(function* () {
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
                ? E.succeed(decodeProfileEvent(e))
                : E.map(I.nowSeconds, (now) => decodeStatusEvent(e, now)),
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
export const CashIntent = ListingSide;
export type CashIntent = typeof CashIntent.Type;
export const ProxyPaymentCurrency = S.String.check(S.isPattern(/^[A-Z]{3}$/));
export type ProxyPaymentCurrency = typeof ProxyPaymentCurrency.Type;
export const ListingAmount = S.String.check(
  S.isPattern(/^\d{1,12}(\.\d{1,2})?$/),
).pipe(S.brand("ListingAmount"));
export type ListingAmount = typeof ListingAmount.Type;
export const ListingCurrency = ProxyPaymentCurrency.pipe(
  S.brand("ListingCurrency"),
);
export type ListingCurrency = typeof ListingCurrency.Type;
export const ListingDescription = I.NonEmptyTrimmed.check(
  S.isMaxLength(LISTING_DESCRIPTION_MAX_LENGTH),
);
export type ListingDescription = typeof ListingDescription.Type;
const optTol = <T extends S.Top>(schema: T) =>
  S.optionalKey(schema.pipe(S.catchDecoding(() => E.succeedNone)));
export class Listing extends S.Class<Listing>("Listing")({
  id: I.NonEmptyTrimmed.check(S.isMaxLength(64)),
  side: ListingSide,
  title: I.NonEmptyTrimmed.check(S.isMaxLength(LISTING_TITLE_MAX_LENGTH)),
  amount: ListingAmount,
  currency: ListingCurrency,
  unit: ListingUnit,
  priceByAgreement: S.optionalKey(S.Literal(true)),
  description: optTol(ListingDescription),
  image: optTol(PrivateImage),
  reach: optTol(ListingReach),
}) {}
export type ListingPriceKind = "amount" | "free" | "by-agreement";
export const listingPriceKind = ({
  amount,
  priceByAgreement,
}: Pick<Listing, "amount" | "priceByAgreement">): ListingPriceKind =>
  Number(amount) > 0 ? "amount" : priceByAgreement ? "by-agreement" : "free";
export class SharedListing extends S.Class<SharedListing>("SharedListing")({
  author: Pk,
  listing: Listing,
}) {}
export class ListingsDocument extends S.Class<ListingsDocument>(
  "ListingsDocument",
)({
  cash: Null(CashIntent).pipe(
    S.withDecodingDefaultType(E.succeed(null)),
    S.withConstructorDefault(E.succeed(null)),
  ),
  listings: defArr(Listing),
  passedOn: optTol(Arr(SharedListing)),
  proxyPaymentCurrencies: optTol(Arr(ProxyPaymentCurrency)),
}) {}
export const emptyListingsDocument = new ListingsDocument({});
export const isEmptyListingsDocument = (doc: ListingsDocument): boolean =>
  doc.cash === null &&
  doc.listings.length === 0 &&
  (doc.passedOn ?? []).length === 0 &&
  (doc.proxyPaymentCurrencies ?? []).length === 0;
export class ListingsAudience extends S.Class<ListingsAudience>(
  "ListingsAudience",
)({ listings: Arr(Listing), recipients: Arr(Pk) }) {}
export class ListingsDraft extends S.Class<ListingsDraft>("ListingsDraft")({
  document: ListingsDocument,
  recipients: Arr(Pk),
  audiences: defArr(ListingsAudience),
}) {}
export class ListingsUpdated extends S.TaggedClass<ListingsUpdated>()(
  "ListingsUpdated",
  {
    pubkey: Pk,
    document: ListingsDocument,
    reachesReader: S.Boolean,
    updatedAt: Sec,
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
  { eventId: Null(D.EventId), reason: ListingsDropReason },
) {}

// --- Shared listing chat messages ---
export interface SharedListingMessage {
  readonly note: string;
  readonly shared: SharedListing;
}
const SharedListingMarker = S.StringFromBase64Url.pipe(
  S.decodeTo(S.fromJsonString(SharedListing)),
);
const [encodeMarker, decodeMarker] = [
  S.encodeSync(SharedListingMarker),
  S.decodeUnknownOption(SharedListingMarker),
];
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
  const shared = O.getOrNull(
    decodeMarker(marker.slice(I.SHARED_LISTING_MARKER_PREFIX.length)),
  );
  return !shared || lines.at(-2) !== authorLine(shared.author)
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
const [encodeDocument, decodeDocument] = jsonCodec(ListingsDocument);
const [encodePart, decodePart] = jsonCodec(Arr(Listing));
const [encodePartKeys, decodePartKeys] = jsonCodec(
  Arr(S.Tuple([S.Int, S.String])),
);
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
  const keeping = (n: number) =>
    new ListingsDocument({ ...doc, passedOn: passedOn.slice(0, n) });
  const fits = (n: number) => {
    try {
      return (
        encrypt(encodeDocument(keeping(n)), contentKey).length +
          reservedBytes +
          SIGNED_OVERHEAD <=
        LISTINGS_MAX_EVENT_BYTES
      );
    } catch {
      return false;
    }
  };
  if (passedOn.length === 0 || fits(passedOn.length)) return doc;
  let [lo, hi] = [0, passedOn.length - 1];
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(mid)) lo = mid;
    else hi = mid - 1;
  }
  return lo === 0
    ? new ListingsDocument(Struct.omit(doc, ["passedOn"]))
    : keeping(lo);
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
      ...(parts.length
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
): R.Result<
  { readonly document: ListingsDocument; readonly reachesReader: boolean },
  ListingsDropReason
> => {
  if (event.kind !== LISTINGS_KIND) return R.fail("unsupported-kind");
  const match = CHUNK_D_TAG.exec(I.firstTagValue(event.tags, "d") ?? "");
  if (!match) return R.fail("other-d-tag");
  const count = I.firstTagValue(event.tags, LISTINGS_CHUNKS_TAG) ?? "1";
  const [chunk, chunks] = [Number(match[1] ?? "0"), Number(count)];
  if (!CHUNK_COUNT.test(count) || chunk >= chunks)
    return R.fail("malformed-chunk");
  const key = nip44ConversationKey(secretKey, event.pubkey);
  const slotId = listingsSlotId(key);
  if (listingsChunkOf(slotId, chunks) !== chunk) return R.fail("other-chunk");
  const slot = I.tagsNamed(event.tags, LISTINGS_SLOT_TAG).find(
    (t) => t[1] === slotId,
  );
  if (slot?.[2] === undefined)
    return R.succeed({ document: emptyListingsDocument, reachesReader: false });
  const contentKeyHex = I.tryDecryptNip44(slot[2], key);
  if (!contentKeyHex || !I.HEX_64.test(contentKeyHex))
    return R.fail("undecryptable");
  const json = I.tryDecryptNip44(event.content, hexToBytes(contentKeyHex));
  if (json === null) return R.fail("undecryptable");
  const doc = O.getOrNull(decodeDocument(json));
  if (!doc) return R.fail("malformed-document");
  const extra: Array<Listing> = [];
  if (slot[3] !== undefined) {
    const keys = O.getOrNull(
      decodePartKeys(I.tryDecryptNip44(slot[3], key) ?? ""),
    );
    const parts = I.tagsNamed(event.tags, LISTINGS_PART_TAG);
    for (const [idx, keyHex] of keys ?? []) {
      const part = parts[idx]?.[1];
      if (!part || !I.HEX_64.test(keyHex)) continue;
      const partJson = I.tryDecryptNip44(part, hexToBytes(keyHex));
      if (partJson !== null)
        extra.push(...O.getOrElse(decodePart(partJson), () => []));
    }
  }
  return R.succeed({
    document: extra.length
      ? new ListingsDocument({ ...doc, listings: [...doc.listings, ...extra] })
      : doc,
    reachesReader: true,
  });
};
export interface ListingsWatchOptions {
  readonly resubscribeDelay?: Dur.Duration;
  readonly knownUpdatedAt?: (pubkey: D.Pubkey) => number | undefined;
}
const makeListings = E.map(Del.makeDeliveryContext, (ctx) => {
  const publications = Semaphore.makeUnsafe(1);
  let publishedAt: D.UnixSeconds | undefined;
  return {
    publish: (
      draft: ListingsDraft,
    ): E.Effect<ReadonlyArray<D.PlainEventReceipt>, D.NoRelayAcceptedEvent> =>
      publications.withPermit(
        E.gen(function* () {
          const sentAt = yield* Del.replacementDate(publishedAt);
          publishedAt = sentAt;
          const result = yield* E.forEach(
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
          E.succeed(
            R.map(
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
});
export class Listings extends Context.Service<Listings>()("linkstr/Listings", {
  make: makeListings,
}) {
  static readonly layer = Layer.effect(this, this.make);
}
