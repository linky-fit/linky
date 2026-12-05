import { Schema } from "effect";
import { getPublicKey } from "nostr-tools";
import { boundedMemo } from "../internal/boundedMemo";

const HEX_64 = /^[0-9a-f]{64}$/;

// The secp256k1 field prime.
const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;

/** The Legendre symbol (a | P), by the Jacobi symbol's algorithm. */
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

// A 64-hex string is not necessarily a point on the curve; an off-curve
// "pubkey" would make key derivation throw deep inside a send or unwrap.
// x lifts onto it (BIP-340 lift_x) when 0 < x < P and x³ + 7 is a square
// mod P; Hermes tells that from the symbol ~11x faster than from lift_x's root.
const liftsOntoCurve = (hex: string): boolean => {
  const x = BigInt(`0x${hex}`);
  return x > 0n && x < P && legendre(x * x * x + 7n) !== -1;
};

// Lists check the same keys again and again.
const rememberedOnCurve = boundedMemo(liftsOntoCurve, 10_000);

// With `errors: "all"` the schema runs this filter after the pattern failed too.
const isOnCurve = (value: string): boolean =>
  HEX_64.test(value) && rememberedOnCurve(value) === true;

export const Pubkey = Schema.String.check(
  Schema.isPattern(HEX_64),
  Schema.makeFilter(isOnCurve, { expected: "a secp256k1 x-only public key" }),
).pipe(Schema.brand("Pubkey"));
export type Pubkey = typeof Pubkey.Type;
export const isPubkey = Schema.is(Pubkey);

/**
 * Id of the inner (unsigned) rumor — the stable identity of a message or
 * reaction. Distinct from WrapId: gift wraps are regenerated on every publish,
 * rumor ids are not.
 */
export const RumorId = Schema.String.check(Schema.isPattern(HEX_64)).pipe(
  Schema.brand("RumorId"),
);
export type RumorId = typeof RumorId.Type;
export const isRumorId = Schema.is(RumorId);

/** Id of a signed outer gift-wrap event — transport-level identity only. */
export const WrapId = Schema.String.check(Schema.isPattern(HEX_64)).pipe(
  Schema.brand("WrapId"),
);
export type WrapId = typeof WrapId.Type;

/** Id of a signed plain (non-gift-wrapped) event: profile, status, relay lists, … */
export const EventId = Schema.String.check(Schema.isPattern(HEX_64)).pipe(
  Schema.brand("EventId"),
);
export type EventId = typeof EventId.Type;

/**
 * Locally generated id travelling in the ["client", …] tag; the key used to
 * reconcile an optimistic local row with its relay echo.
 */
export const ClientId = Schema.Trimmed.check(Schema.isNonEmpty()).pipe(
  Schema.brand("ClientId"),
);
export type ClientId = typeof ClientId.Type;
export const isClientId = Schema.is(ClientId);

const isRelayUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "wss:" ||
        (url.protocol === "ws:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) &&
      url.hostname.length > 0 &&
      url.username === "" &&
      url.password === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
};

export const RelayUrl = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.makeFilter(isRelayUrl, {
    expected:
      "a wss:// URL, or a loopback ws:// URL for explicitly enabled local development",
  }),
).pipe(Schema.brand("RelayUrl"));
export type RelayUrl = typeof RelayUrl.Type;

export const UnixSeconds = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.brand("UnixSeconds"),
);
export type UnixSeconds = typeof UnixSeconds.Type;
export const isUnixSeconds = Schema.is(UnixSeconds);

const isUsableSecretKey = (bytes: Uint8Array): boolean => {
  if (bytes.length !== 32) return false;
  try {
    getPublicKey(bytes);
    return true;
  } catch {
    return false;
  }
};

export const NostrSecretKey = Schema.Uint8Array.check(
  Schema.makeFilter(isUsableSecretKey, {
    expected: "a 32-byte secp256k1 secret key in curve order",
  }),
).pipe(Schema.brand("NostrSecretKey"));
export type NostrSecretKey = typeof NostrSecretKey.Type;
