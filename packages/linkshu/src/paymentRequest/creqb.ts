import { concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { bech32, bech32m, hex } from "@scure/base";

const TRANSPORT_TYPES = ["nostr", "post"];
const NUT10_KINDS = ["P2PK", "HTLC"];

const utf8 = new TextDecoder("utf-8", { fatal: true });

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** Each entry is a 1-byte tag, a 2-byte big-endian length and the value. */
const readTlv = (bytes: Uint8Array, singleTags: ReadonlyArray<number>) => {
  const view = viewOf(bytes);
  const values = new Map<number, Uint8Array[]>();
  for (let at = 0; at < bytes.length; ) {
    const tag = view.getUint8(at);
    const end = at + 3 + view.getUint16(at + 1);
    if (end > bytes.length) throw new RangeError("TLV value overruns input");
    const seen = values.get(tag) ?? [];
    if (seen.length > 0 && singleTags.includes(tag)) {
      throw new RangeError(`TLV tag ${tag} repeats`);
    }
    values.set(tag, [...seen, bytes.subarray(at + 3, end)]);
    at = end;
  }
  return {
    one: (tag: number) => values.get(tag)?.[0],
    all: (tag: number) => values.get(tag) ?? [],
  };
};

const readU8 = (value: Uint8Array) => {
  if (value.length !== 1) throw new RangeError("u8 is not one byte");
  return viewOf(value).getUint8(0);
};

const readU64 = (value: Uint8Array) => {
  if (value.length !== 8) throw new RangeError("u64 is not eight bytes");
  const number = viewOf(value).getBigUint64(0);
  if (number > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError("u64 exceeds a safe integer");
  }
  return Number(number);
};

const readText = (value: Uint8Array) => utf8.decode(value);

const required = (value: Uint8Array | undefined, field: string) => {
  if (value === undefined) throw new RangeError(`${field} is missing`);
  return value;
};

const optional = <T>(
  value: Uint8Array | undefined,
  read: (value: Uint8Array) => T,
) => (value === undefined ? undefined : read(value));

/** A key and its values, each prefixed by a 1-byte length. */
const readTagTuple = (value: Uint8Array) => {
  const view = viewOf(value);
  const strings: string[] = [];
  for (let at = 0; at < value.length; ) {
    const end = at + 1 + view.getUint8(at);
    if (end > value.length) throw new RangeError("tag tuple overruns input");
    strings.push(readText(value.subarray(at + 1, end)));
    at = end;
  }
  if (strings.length === 0) throw new RangeError("tag tuple has no key");
  return strings;
};

const nip19 = (prefix: string, bytes: Uint8Array) =>
  bech32.encode(prefix, bech32.toWords(bytes), false);

/** An nprofile with the relay hints, or an npub without any. */
const nostrTarget = (pubkey: Uint8Array, relays: ReadonlyArray<string>) => {
  if (pubkey.length !== 32) throw new RangeError("nostr key is not 32 bytes");
  if (relays.length === 0) return nip19("npub", pubkey);
  const relayEntries = relays.map((relay) => {
    const bytes = utf8ToBytes(relay);
    return concatBytes(Uint8Array.of(1, bytes.length), bytes);
  });
  return nip19(
    "nprofile",
    concatBytes(Uint8Array.of(0, 32), pubkey, ...relayEntries),
  );
};

const readTransport = (value: Uint8Array) => {
  const fields = readTlv(value, [0x01, 0x02]);
  const kind = readU8(required(fields.one(0x01), "transport kind"));
  const target = required(fields.one(0x02), "transport target");
  const tags = fields.all(0x03).map(readTagTuple);
  const t = TRANSPORT_TYPES[kind] ?? String(kind);
  if (t !== "nostr") return { t, a: readText(target), g: tags };
  const relays = tags.flatMap(([key, ...values]) =>
    key === "r" ? values : [],
  );
  return {
    t,
    a: nostrTarget(target, relays),
    g: tags.filter(([key]) => key !== "r"),
  };
};

const readNut10 = (value: Uint8Array) => {
  const fields = readTlv(value, [0x01, 0x02]);
  const kind = readU8(required(fields.one(0x01), "nut10 kind"));
  return {
    k: NUT10_KINDS[kind] ?? String(kind),
    d: readText(required(fields.one(0x02), "nut10 data")),
    t: fields.all(0x03).map(readTagTuple),
  };
};

const readMethod = (value: Uint8Array) => {
  const fields = readTlv(value, [0x01, 0x02]);
  return {
    mn: readText(required(fields.one(0x01), "method name")),
    mf: optional(fields.one(0x02), readU64),
  };
};

const readNutroot = (value: Uint8Array) => {
  const receiverKey = readTlv(value, [0x01]).one(0x01);
  return { k: hex.encode(required(receiverKey, "nutroot key")) };
};

const readUnit = (value: Uint8Array) =>
  value.length === 1 && value[0] === 0 ? "sat" : readText(value);

const readRequest = (bytes: Uint8Array) => {
  const fields = readTlv(
    bytes,
    [0x01, 0x02, 0x03, 0x04, 0x06, 0x08, 0x09, 0x0b],
  );
  return {
    i: optional(fields.one(0x01), readText),
    a: optional(fields.one(0x02), readU64),
    u: optional(fields.one(0x03), readUnit),
    s: optional(fields.one(0x04), (value) => readU8(value) === 1),
    m: fields.all(0x05).map(readText),
    d: optional(fields.one(0x06), readText),
    t: fields.all(0x07).map(readTransport),
    nut10: optional(fields.one(0x08), readNut10),
    mp: optional(fields.one(0x09), (value) => readU8(value) === 1),
    sm: fields.all(0x0a).map(readMethod),
    nutroot: optional(fields.one(0x0b), readNutroot),
  };
};

/**
 * A NUT-26 `creqb1…` request (TLV, then bech32m) in either letter case, as
 * the NUT-18 JSON a `creqA…` request's CBOR holds; null for anything else.
 */
export const decodeCreqB = (text: string): Record<string, unknown> | null => {
  try {
    const { prefix, bytes } = bech32m.decodeToBytes(text);
    return prefix === "creqb" ? readRequest(bytes) : null;
  } catch {
    return null;
  }
};
