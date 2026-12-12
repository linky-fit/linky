import {
  Clock,
  Duration,
  Effect,
  Predicate,
  Queue,
  Random,
  Result,
  Schema as S,
  Struct,
  type Cause,
  type Scope,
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
export const nowSeconds: Effect.Effect<D.UnixSeconds> = Effect.map(
  Clock.currentTimeMillis,
  (ms) => D.UnixSeconds.make(Math.max(1, Math.floor(ms / 1000))),
);
export const freshClientId = Effect.sync(() =>
  D.ClientId.make(crypto.randomUUID()),
);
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
export const acquireStreamQueue = <A>(
  make: Effect.Effect<Queue.Queue<A, Cause.Done>>,
): Effect.Effect<Queue.Queue<A, Cause.Done>, never, Scope.Scope> =>
  Effect.acquireRelease(make, (q) =>
    Effect.andThen(Queue.end(q), Queue.shutdown(q)),
  );
const nextMacrotask = Effect.callback<void>((resume) => {
  const t = setTimeout(() => resume(Effect.void), 0);
  return Effect.sync(() => clearTimeout(t));
});
export const makeTimeSlicedYield = (sliceMs = 32): Effect.Effect<void> => {
  let busy = performance.now();
  return Effect.suspend(() =>
    performance.now() - busy < sliceMs
      ? Effect.void
      : Effect.andThen(
          nextMacrotask,
          Effect.sync(() => {
            busy = performance.now();
          }),
        ),
  );
};
export const resubscribeForever = (
  attempt: Effect.Effect<unknown, unknown>,
  baseDelay: Duration.Duration,
): Effect.Effect<never> =>
  Effect.gen(function* () {
    const baseMs = Duration.toMillis(baseDelay);
    let delayMs = baseMs;
    while (true) {
      const start = yield* Clock.currentTimeMillis;
      yield* Effect.ignore(attempt);
      if ((yield* Clock.currentTimeMillis) - start >= baseMs * 6)
        delayMs = baseMs;
      yield* Effect.sleep(
        Duration.millis(
          Math.round(delayMs * (0.8 + 0.4 * (yield* Random.next))),
        ),
      );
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
    readonly decode: (raw: string) => A | null;
    readonly encode: (value: A) => string;
  },
) => ({
  read: (): A | null => {
    const raw = storage.getItem(key);
    return raw === null ? null : codec.decode(raw);
  },
  write: (v: A) => storage.setItem(key, codec.encode(v)),
});
export const chunkAuthors = <A>(authors: ReadonlyArray<A>): Array<Array<A>> => {
  const out: Array<Array<A>> = [];
  for (let i = 0; i < authors.length; i += 50)
    out.push(authors.slice(i, i + 50));
  return out;
};
export const subscriptionRequests = (
  filters: ReadonlyArray<Filter>,
): Array<Array<Filter>> => {
  const byKinds = new Map<string, Array<Filter>>();
  for (const f of filters) {
    const k = JSON.stringify(f.kinds ?? []);
    byKinds.set(k, [...(byKinds.get(k) ?? []), f]);
  }
  return [...byKinds.values()].flatMap((g) => {
    const reqs: Array<Array<Filter>> = [];
    for (let i = 0; i < g.length; i += 10) reqs.push(g.slice(i, i + 10));
    return reqs;
  });
};
const isNut18ProofPayload = (v: string) => {
  const t = v.trimStart();
  if (!t.startsWith("{")) return false;
  try {
    const p: unknown = JSON.parse(t);
    return Predicate.isObject(p) && "proofs" in p && Array.isArray(p["proofs"]);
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
    return isNut18ProofPayload(value)
      ? "[redacted cashu token]"
      : value.replace(
          listingMarker,
          `${SHARED_LISTING_MARKER_PREFIX}[redacted listing]`,
        );
  if (!Predicate.isObject(value)) return value;
  if (
    typeof value["encryptionAlgorithm"] === "string" &&
    typeof value["key"] === "string" &&
    typeof value["nonce"] === "string"
  )
    return Struct.omit(value, ["key", "nonce"]);
  if (typeof value["app"] === "string" && typeof value["content"] === "string")
    return { ...value, content: "[redacted app message]" };
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (
      k === "token" &&
      typeof v === "string" &&
      (v.startsWith("cashu") || isNut18ProofPayload(v))
    ) {
      out[k] = "[redacted cashu token]";
      changed = true;
      continue;
    }
    const next = redactInspectorSecrets(v);
    if (next !== v) changed = true;
    out[k] = next;
  }
  return changed ? out : value;
};
// Mutable so values are structurally assignable to nostr-tools' Event type.
export const NostrTags = S.mutable(S.Array(S.mutable(S.Array(S.String))));
export type NostrTags = typeof NostrTags.Type;
const NostrSignature = S.String.check(S.isPattern(/^[0-9a-f]{128}$/));
export class SignedWrapEvent extends S.Class<SignedWrapEvent>(
  "SignedWrapEvent",
)({
  id: D.WrapId,
  pubkey: D.Pubkey,
  created_at: S.Int,
  kind: S.Literal(1059),
  tags: NostrTags,
  content: S.NonEmptyString,
  sig: NostrSignature,
}) {}
export class SignedPlainEvent extends S.Class<SignedPlainEvent>(
  "SignedPlainEvent",
)({
  id: D.EventId,
  pubkey: D.Pubkey,
  created_at: D.UnixSeconds,
  kind: S.Int,
  tags: NostrTags,
  content: S.String,
  sig: NostrSignature,
}) {}
export class SignedSealEvent extends S.Class<SignedSealEvent>(
  "SignedSealEvent",
)({
  id: S.String,
  pubkey: D.Pubkey,
  created_at: S.Int,
  kind: S.Literal(13),
  tags: NostrTags,
  content: S.NonEmptyString,
  sig: S.String,
}) {}
export class Rumor extends S.Class<Rumor>("Rumor")({
  id: S.String,
  pubkey: D.Pubkey,
  created_at: D.UnixSeconds,
  kind: S.Int,
  tags: NostrTags,
  content: S.String,
}) {}
export const rumorWithHash = (f: {
  readonly pubkey: D.Pubkey;
  readonly created_at: D.UnixSeconds;
  readonly kind: number;
  readonly tags: NostrTags;
  readonly content: string;
}): Rumor => new Rumor({ ...f, id: getEventHash(f) });
export const peerRumor = (
  author: D.Pubkey,
  to: D.Pubkey,
  clientId: D.ClientId,
  sentAt: D.UnixSeconds,
  kind: number,
  extraTags: NostrTags,
  content: string,
): Rumor =>
  rumorWithHash({
    pubkey: author,
    created_at: sentAt,
    kind,
    tags: [["p", to], ["p", author], ["client", clientId], ...extraTags],
    content,
  });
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
  const m = tags.filter((t) => t[0] === name);
  return m.length === 1 ? (m[0]?.[1] ?? null) : null;
};
export const hasTag = (tags: NostrTags, name: string, value: string) =>
  tags.some((t) => t[0] === name && t[1] === value);
export const clientIdFromTags = (
  tags: NostrTags,
  trim = false,
): D.ClientId | null => {
  const v = trim
    ? firstTrimmedTagValue(tags, "client")
    : firstTagValue(tags, "client");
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
): Result.Result<SignedPlainEvent, "malformed-event"> =>
  decodeSignedResult(raw).pipe(
    Result.mapError((): "malformed-event" => "malformed-event"),
  );
export const decodeVerifiedPlainEvent = (
  raw: unknown,
): Result.Result<SignedPlainEvent, PlainEventFailure> =>
  Result.flatMap(decodeUnverifiedPlainEvent(raw), (e) =>
    verifyNostrEvent(e) ? Result.succeed(e) : Result.fail("invalid-signature"),
  );
