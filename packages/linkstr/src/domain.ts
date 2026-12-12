import { Option, Schema as S } from "effect";
import { nip19 } from "nostr-tools";
import {
  isValidSecp256k1SecretKey,
  nip44ConversationKey,
  secp256k1PublicKey,
} from "./internal/secp256k1";

export const DEFAULT_NOSTR_RELAYS = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://relay.0xchat.com",
];
const HEX_64 = /^[0-9a-f]{64}$/;
const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const memo = <A, B>(fn: (k: A) => B, limit: number): ((k: A) => B) => {
  const m = new Map<A, B>();
  return (k) => {
    if (m.has(k)) return m.get(k)!;
    const v = fn(k);
    if (m.size >= limit) m.clear();
    m.set(k, v);
    return v;
  };
};
const legendre = (a: bigint): number => {
  let [top, bottom, sign] = [a % P, P, 1];
  while (top !== 0n) {
    while ((top & 1n) === 0n) {
      top >>= 1n;
      if ((bottom & 7n) === 3n || (bottom & 7n) === 5n) sign = -sign;
    }
    [top, bottom] = [bottom, top];
    if ((top & 3n) === 3n && (bottom & 3n) === 3n) sign = -sign;
    top %= bottom;
  }
  return bottom === 1n ? sign : 0;
};
// BIP-340 lift_x quadratic-residue check; Legendre symbol is ~11x faster than sqrt on Hermes.
const onCurve = memo((hex: string): boolean => {
  const x = BigInt(`0x${hex}`);
  return x > 0n && x < P && legendre(x * x * x + 7n) !== -1;
}, 10_000);
const hex64 = S.String.check(S.isPattern(HEX_64));
export const Pubkey = hex64
  .check(
    S.makeFilter((v: string) => HEX_64.test(v) && onCurve(v), {
      expected: "a secp256k1 x-only public key",
    }),
  )
  .pipe(S.brand("Pubkey"));
export type Pubkey = typeof Pubkey.Type;
export const isPubkey = S.is(Pubkey);
export const RumorId = hex64.pipe(S.brand("RumorId"));
export type RumorId = typeof RumorId.Type;
export const isRumorId = S.is(RumorId);
export const WrapId = hex64.pipe(S.brand("WrapId"));
export type WrapId = typeof WrapId.Type;
export const EventId = hex64.pipe(S.brand("EventId"));
export type EventId = typeof EventId.Type;
export const ClientId = S.Trimmed.check(S.isNonEmpty()).pipe(
  S.brand("ClientId"),
);
export type ClientId = typeof ClientId.Type;
export const isClientId = S.is(ClientId);
const isRelayUrl = (v: string): boolean => {
  try {
    const u = new URL(v);
    return (
      (u.protocol === "wss:" ||
        (u.protocol === "ws:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname))) &&
      u.hostname.length > 0 &&
      u.username === "" &&
      u.password === "" &&
      u.hash === ""
    );
  } catch {
    return false;
  }
};
export const RelayUrl = S.Trimmed.check(
  S.isNonEmpty(),
  S.makeFilter(isRelayUrl, {
    expected:
      "a wss:// URL, or a loopback ws:// URL for explicitly enabled local development",
  }),
).pipe(S.brand("RelayUrl"));
export type RelayUrl = typeof RelayUrl.Type;
export const UnixSeconds = S.Int.check(S.isGreaterThan(0)).pipe(
  S.brand("UnixSeconds"),
);
export type UnixSeconds = typeof UnixSeconds.Type;
export const isUnixSeconds = S.is(UnixSeconds);
export const NostrSecretKey = S.Uint8Array.check(
  S.makeFilter(isValidSecp256k1SecretKey, {
    expected: "a 32-byte secp256k1 secret key in curve order",
  }),
).pipe(S.brand("NostrSecretKey"));
export type NostrSecretKey = typeof NostrSecretKey.Type;
export class RelayPublishResult extends S.Class<RelayPublishResult>(
  "RelayPublishResult",
)({ relay: RelayUrl, accepted: S.Boolean, detail: S.NullOr(S.String) }) {}
export class RelayUnreachable extends S.TaggedError<RelayUnreachable>()(
  "RelayUnreachable",
  { relay: RelayUrl, detail: S.NullOr(S.String) },
) {}
export class RelayRejection extends S.Class<RelayRejection>("RelayRejection")({
  relay: RelayUrl,
  detail: S.NullOr(S.String),
}) {}
export class WrapDelivery extends S.Class<WrapDelivery>("WrapDelivery")({
  wrapId: WrapId,
  acceptedBy: S.Array(RelayUrl),
  rejectedBy: S.Array(RelayRejection),
}) {
  get accepted(): boolean {
    return this.acceptedBy.length > 0;
  }
}
const plainReceiptFields = {
  eventId: EventId,
  kind: S.Int,
  sentAt: UnixSeconds,
  results: S.Array(RelayPublishResult),
};
export class PlainEventReceipt extends S.Class<PlainEventReceipt>(
  "PlainEventReceipt",
)(plainReceiptFields) {
  get accepted(): boolean {
    return this.results.some((r) => r.accepted);
  }
}
const single = {
  rumorId: RumorId,
  clientId: ClientId,
  sentAt: UnixSeconds,
  recipientCopy: WrapDelivery,
};
const peer = { ...single, selfCopy: WrapDelivery };
const failuresField = { failures: S.Array(RelayRejection) };
export class NoRelayReachable extends S.TaggedError<NoRelayReachable>()(
  "NoRelayReachable",
  peer,
) {}
export class RecipientNotReached extends S.TaggedError<RecipientNotReached>()(
  "RecipientNotReached",
  peer,
) {}
export class WrapNotDelivered extends S.TaggedError<WrapNotDelivered>()(
  "WrapNotDelivered",
  single,
) {}
export class NoRelayAcceptedEvent extends S.TaggedError<NoRelayAcceptedEvent>()(
  "NoRelayAcceptedEvent",
  plainReceiptFields,
) {}
export class AllRelaysUnreachable extends S.TaggedError<AllRelaysUnreachable>()(
  "AllRelaysUnreachable",
  failuresField,
) {}
export class SomeRelaysUnanswered extends S.TaggedError<SomeRelaysUnanswered>()(
  "SomeRelaysUnanswered",
  failuresField,
) {}
export class NoReadRelaysConfigured extends S.TaggedError<NoReadRelaysConfigured>()(
  "NoReadRelaysConfigured",
  {},
) {}

// --- Identity & NIP-19 codecs ---
const decodeSk = S.decodeUnknownOption(NostrSecretKey);
const decodePk = S.decodeUnknownOption(Pubkey);
const isRelay = S.is(RelayUrl);
export const decodeNsec = (v: string): NostrSecretKey | null => {
  try {
    const d = nip19.decode(v);
    return d.type === "nsec" ? Option.getOrNull(decodeSk(d.data)) : null;
  } catch {
    return null;
  }
};
export const encodeNsec = (sk: NostrSecretKey): string => nip19.nsecEncode(sk);
export const decodeNpub: (v: string) => Pubkey | null = memo((v) => {
  try {
    const d = nip19.decode(v);
    return d.type === "npub" ? Option.getOrNull(decodePk(d.data)) : null;
  } catch {
    return null;
  }
}, 10_000);
export const encodeNpub = (pk: Pubkey): string => nip19.npubEncode(pk);
export const derivePubkey = (sk: NostrSecretKey): Pubkey =>
  Pubkey.make(secp256k1PublicKey(sk));
export const deriveConversationKey = (
  sk: NostrSecretKey,
  pk: Pubkey,
): Uint8Array => nip44ConversationKey(sk, pk);
export const parsePubkey = (v: string): Pubkey | null =>
  decodeNpub(v) ?? Option.getOrNull(decodePk(v.toLowerCase()));
export const identityFromNsec = (
  v: string,
): { secretKey: NostrSecretKey; pubkey: Pubkey } | null => {
  const secretKey = decodeNsec(v);
  return secretKey ? { secretKey, pubkey: derivePubkey(secretKey) } : null;
};
export const decodeNprofile = (
  v: string,
): { pubkey: Pubkey; relays: ReadonlyArray<RelayUrl> } | null => {
  try {
    const d = nip19.decode(v.trim());
    if (d.type !== "nprofile") return null;
    const pubkey = Option.getOrNull(decodePk(d.data.pubkey));
    if (pubkey === null) return null;
    return {
      pubkey,
      relays: [
        ...new Set((d.data.relays ?? []).map((r) => r.trim()).filter(isRelay)),
      ],
    };
  } catch {
    return null;
  }
};
export const decodeNprofilePubkey = (v: string): Pubkey | null =>
  decodeNprofile(v)?.pubkey ?? null;
export const encodeNprofile = (pk: Pubkey, relays: readonly string[]): string =>
  nip19.nprofileEncode({ pubkey: pk, relays: [...relays] });
export const InboxDelivery = S.Literals(["backfill", "live"]);
export type InboxDelivery = typeof InboxDelivery.Type;
export const DropReason = S.Literals([
  "malformed-wrap",
  "invalid-wrap",
  "invalid-rumor-timestamp",
  "not-addressed-to-me",
  "unwrap-failed",
  "invalid-seal",
  "sender-forged",
  "malformed-rumor",
  "forged-rumor-id",
  "unsupported-kind",
  "invalid-reaction",
  "invalid-retraction",
  "invalid-message",
  "invalid-image",
  "invalid-edit",
  "invalid-deletion",
  "empty-message",
  "nested-payload",
  "invalid-notice",
  "invalid-bank-offer",
  "invalid-seen-receipt",
  "invalid-app-message",
]);
export type DropReason = typeof DropReason.Type;
export class WrapDropped extends S.TaggedClass<WrapDropped>()("WrapDropped", {
  wrapId: S.NullOr(WrapId),
  reason: DropReason,
}) {}
