import {
  Clock,
  Duration as Dur,
  Effect as E,
  Option as O,
  Predicate as P,
  Queue as Q,
  Random,
  Result as R,
  Schema as S,
  Stream,
  Struct,
  type Cause,
} from "effect";
import { finalizeEvent, getEventHash, type Filter } from "nostr-tools";
import { decrypt } from "nostr-tools/nip44";
import * as D from "../domain";
import { verifyNostrEvent } from "./secp256k1";

export const HEX_64 = /^[0-9a-f]{64}$/;
export const NonEmptyTrimmed = S.Trimmed.check(S.isNonEmpty());
export const PositiveInt = S.Int.check(S.isGreaterThan(0));
export const SHARED_LISTING_MARKER_PREFIX = "linky:listing:v1:";
export const singleReceiptFields = {
  rumorId: D.RumorId,
  clientId: D.ClientId,
  sentAt: D.UnixSeconds,
  recipientCopy: D.WrapDelivery,
};
export const peerReceiptFields = {
  ...singleReceiptFields,
  selfCopy: D.WrapDelivery,
};
export const nowSeconds: E.Effect<D.UnixSeconds> = E.map(
  Clock.currentTimeMillis,
  (ms) => D.UnixSeconds.make(Math.max(1, Math.floor(ms / 1000))),
);
export const freshClientId = E.sync(() => D.ClientId.make(crypto.randomUUID()));
export const jsonDecoder = <A, T>(schema: S.Codec<A, T>) =>
  S.decodeUnknownOption(S.fromJsonString(schema));
export const DEFAULT_SEEN_WRAP_IDS_CAPACITY = 4096;
export const makeSeenWrapIds = (capacity: number) => {
  const seen = new Set<string>();
  return {
    has: (id: string) => seen.has(id),
    add: (id: string) => {
      seen.add(id);
      if (seen.size > capacity) {
        const oldest = seen.values().next().value;
        if (oldest !== undefined) seen.delete(oldest);
      }
    },
  };
};
export const acquireStreamQueue = <A>(make: E.Effect<Q.Queue<A, Cause.Done>>) =>
  E.acquireRelease(make, (q) => E.andThen(Q.end(q), Q.shutdown(q)));
export const compactMapEffect = <A, B, Err, Req>(
  s: Stream.Stream<A, Err, Req>,
  f: (a: A) => E.Effect<O.Option<B>>,
) =>
  s.pipe(
    Stream.mapEffect(f),
    Stream.filter(O.isSome),
    Stream.map(({ value }) => value),
  );
const nextMacrotask = E.callback<void>((resume) => {
  const t = setTimeout(() => resume(E.void), 0);
  return E.sync(() => clearTimeout(t));
});
export const makeTimeSlicedYield = (sliceMs = 32): E.Effect<void> => {
  let busy = performance.now();
  const yieldNow = E.andThen(
    nextMacrotask,
    E.sync(() => void (busy = performance.now())),
  );
  return E.suspend(() =>
    performance.now() - busy < sliceMs ? E.void : yieldNow,
  );
};
export const resubscribeForever = (
  attempt: E.Effect<unknown, unknown>,
  baseDelay: Dur.Duration,
): E.Effect<never> =>
  E.gen(function* () {
    const baseMs = Dur.toMillis(baseDelay);
    let delayMs = baseMs;
    for (;;) {
      const start = yield* Clock.currentTimeMillis;
      yield* E.ignore(attempt);
      if ((yield* Clock.currentTimeMillis) - start >= baseMs * 6)
        delayMs = baseMs;
      const ms = Math.round(delayMs * (0.8 + 0.4 * (yield* Random.next)));
      yield* E.sleep(Dur.millis(ms));
      delayMs = Math.min(delayMs * 2, baseMs * 12);
    }
  });
export interface StringStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
export const stringStorageSlot = <A>(
  storage: StringStorage,
  key: string,
  codec: {
    readonly decode: (r: string) => A | null;
    readonly encode: (v: A) => string;
  },
) => ({
  read: (): A | null => {
    const raw = storage.getItem(key);
    return raw === null ? null : codec.decode(raw);
  },
  write: (v: A) => storage.setItem(key, codec.encode(v)),
});
export const chunkBy = <A>(xs: ReadonlyArray<A>, size: number) => {
  const out: Array<Array<A>> = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
};
export const chunkAuthors = <A>(xs: ReadonlyArray<A>) => chunkBy(xs, 50);
export const subscriptionRequests = (fs: ReadonlyArray<Filter>) => {
  const byKinds = new Map<string, Array<Filter>>();
  for (const f of fs) {
    const k = JSON.stringify(f.kinds ?? []);
    byKinds.set(k, [...(byKinds.get(k) ?? []), f]);
  }
  return [...byKinds.values()].flatMap((g) => chunkBy(g, 10));
};
const isNut18 = (v: string) => {
  const t = v.trimStart();
  if (!t.startsWith("{")) return false;
  try {
    const p: unknown = JSON.parse(t);
    return P.isObject(p) && Array.isArray(p["proofs"]);
  } catch {
    return false;
  }
};
const listingMarker = new RegExp(`${SHARED_LISTING_MARKER_PREFIX}[\\w-]+`, "g");
export const redactInspectorSecrets = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    const next = value.map(redactInspectorSecrets);
    return next.every((n, i) => n === value[i]) ? value : next;
  }
  if (typeof value === "string")
    return isNut18(value)
      ? "[redacted cashu token]"
      : value.replace(
          listingMarker,
          `${SHARED_LISTING_MARKER_PREFIX}[redacted listing]`,
        );
  if (!P.isObject(value)) return value;
  const isImg =
    typeof value["encryptionAlgorithm"] === "string" &&
    typeof value["key"] === "string" &&
    typeof value["nonce"] === "string";
  if (isImg) return Struct.omit(value, ["key", "nonce"]);
  if (typeof value["app"] === "string" && typeof value["content"] === "string")
    return { ...value, content: "[redacted app message]" };
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    const isTok =
      k === "token" &&
      typeof v === "string" &&
      (v.startsWith("cashu") || isNut18(v));
    const next = isTok ? "[redacted cashu token]" : redactInspectorSecrets(v);
    if (next !== v) changed = true;
    out[k] = next;
  }
  return changed ? out : value;
};
// Mutable so values are structurally assignable to nostr-tools' Event type.
export const NostrTags = S.mutable(S.Array(S.mutable(S.Array(S.String))));
export type NostrTags = typeof NostrTags.Type;
const NostrSignature = S.String.check(S.isPattern(/^[0-9a-f]{128}$/));
const baseEv = { pubkey: D.Pubkey, tags: NostrTags };
export class SignedWrapEvent extends S.Class<SignedWrapEvent>(
  "SignedWrapEvent",
)({
  ...baseEv,
  id: D.WrapId,
  created_at: S.Int,
  kind: S.Literal(1059),
  content: S.NonEmptyString,
  sig: NostrSignature,
}) {}
export class SignedPlainEvent extends S.Class<SignedPlainEvent>(
  "SignedPlainEvent",
)({
  ...baseEv,
  id: D.EventId,
  created_at: D.UnixSeconds,
  kind: S.Int,
  content: S.String,
  sig: NostrSignature,
}) {}
export class SignedSealEvent extends S.Class<SignedSealEvent>(
  "SignedSealEvent",
)({
  ...baseEv,
  id: S.String,
  created_at: S.Int,
  kind: S.Literal(13),
  content: S.NonEmptyString,
  sig: S.String,
}) {}
export class Rumor extends S.Class<Rumor>("Rumor")({
  ...baseEv,
  id: S.String,
  created_at: D.UnixSeconds,
  kind: S.Int,
  content: S.String,
}) {}
type RumorInput = {
  readonly pubkey: D.Pubkey;
  readonly created_at: D.UnixSeconds;
  readonly kind: number;
  readonly tags: NostrTags;
  readonly content: string;
};
export const rumorWithHash = (f: RumorInput): Rumor =>
  new Rumor({ ...f, id: getEventHash(f) });
export interface RumorMeta {
  readonly author: D.Pubkey;
  readonly to: D.Pubkey;
  readonly clientId: D.ClientId;
  readonly sentAt: D.UnixSeconds;
  readonly rumor: (kind: number, extra: NostrTags, content: string) => Rumor;
  readonly tail: (
    kind: number,
    mid: NostrTags,
    content: string,
    head?: NostrTags,
  ) => Rumor;
}
export const makeRumorMeta = (
  author: D.Pubkey,
  to: D.Pubkey,
  sentAt: D.UnixSeconds,
  clientId: D.ClientId,
): RumorMeta => {
  const mk = (kind: number, tags: NostrTags, content: string) =>
    rumorWithHash({ pubkey: author, created_at: sentAt, kind, tags, content });
  return {
    author,
    to,
    clientId,
    sentAt,
    rumor: (k, extra, c) =>
      mk(k, [["p", to], ["p", author], ["client", clientId], ...extra], c),
    tail: (k, mid, c, head = []) =>
      mk(
        k,
        [...head, ["p", to], ["p", author], ...mid, ["client", clientId]],
        c,
      ),
  };
};
export const firstTagValue = (tags: NostrTags, name: string): string | null =>
  tags.find((t) => t[0] === name && t[1] !== undefined)?.[1] ?? null;
export const tagValues = (tags: NostrTags, name: string): Array<string> =>
  tags.flatMap((t) => (t[0] === name && t[1] !== undefined ? [t[1]] : []));
export const tagsNamed = (tags: NostrTags, name: string): NostrTags =>
  tags.filter((t) => t[0] === name);
export const firstTrimmedTagValue = (tags: NostrTags, name: string) =>
  tagValues(tags, name)
    .map((v) => v.trim())
    .find((v) => v.length > 0) ?? null;
export const singleTagValue = (tags: NostrTags, name: string) => {
  const m = tagsNamed(tags, name);
  return m.length === 1 ? (m[0]?.[1] ?? null) : null;
};
export const hasTag = (tags: NostrTags, name: string, value: string) =>
  tags.some((t) => t[0] === name && t[1] === value);
export const clientIdFromTags = (tags: NostrTags, trim = false) => {
  const v = (trim ? firstTrimmedTagValue : firstTagValue)(tags, "client");
  return v !== null && D.isClientId(v) ? v : null;
};
export const tryDecryptNip44 = (payload: string, key: Uint8Array) => {
  try {
    return decrypt(payload, key);
  } catch {
    return null;
  }
};
export interface PlainEventTemplate {
  readonly kind: number;
  readonly tags: NostrTags;
  readonly content: string;
}
export type PlainEventFailure = "malformed-event" | "invalid-signature";
const decodeSigned = S.decodeUnknownSync(SignedPlainEvent);
const decodeSignedResult = S.decodeUnknownResult(SignedPlainEvent);
export const signPlainEvent = (
  t: PlainEventTemplate,
  createdAt: D.UnixSeconds,
  sk: D.NostrSecretKey,
): SignedPlainEvent =>
  decodeSigned(finalizeEvent({ ...t, created_at: createdAt }, sk));
export const decodeUnverifiedPlainEvent = (
  raw: unknown,
): R.Result<SignedPlainEvent, "malformed-event"> =>
  R.mapError(decodeSignedResult(raw), () => "malformed-event" as const);
export const decodeVerifiedPlainEvent = (
  raw: unknown,
): R.Result<SignedPlainEvent, PlainEventFailure> =>
  R.flatMap(decodeUnverifiedPlainEvent(raw), (e) =>
    verifyNostrEvent(e) ? R.succeed(e) : R.fail("invalid-signature"),
  );
