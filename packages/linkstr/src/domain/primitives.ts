import { schnorr } from "@noble/curves/secp256k1";
import { Schema } from "effect";
import { getPublicKey } from "nostr-tools";

const HEX_64 = /^[0-9a-f]{64}$/;

// A 64-hex string is not necessarily a point on the curve; an off-curve
// "pubkey" would make key derivation throw deep inside a send or unwrap.
const liftsOntoCurve = (hex: string): boolean => {
  try {
    schnorr.utils.lift_x(BigInt(`0x${hex}`));
    return true;
  } catch {
    return false;
  }
};

const CURVE_CHECK_CAPACITY = 10_000;
const curveChecks = new Map<string, boolean>();

// lift_x is BigInt math, which Hermes runs ~1 ms a key; lists check the same keys again and again.
const isOnCurve = (hex: string): boolean => {
  const known = curveChecks.get(hex);
  if (known !== undefined) return known;
  const onCurve = liftsOntoCurve(hex);
  if (curveChecks.size >= CURVE_CHECK_CAPACITY) curveChecks.clear();
  curveChecks.set(hex, onCurve);
  return onCurve;
};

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
