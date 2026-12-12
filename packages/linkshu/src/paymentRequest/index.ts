import { concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { base64urlnopad, bech32, bech32m, hex } from "@scure/base";
import { decode, encode } from "cbor-x";
import { Option, Schema } from "effect";
import {
  isLightningAddress,
  stripLightningPrefix,
} from "../lnurl/lightningAddress";

const PREFIX = "creqA";
const TRANSPORTS = ["nostr", "post"];
const NUT10 = ["P2PK", "HTLC"];
const RESERVED = new Set([
  "amount",
  "label",
  "lightning",
  "lnurl",
  "lno",
  "message",
  "creq",
  "pj",
  "pjos",
]);
const utf8 = new TextDecoder("utf-8", { fatal: true });
const viewOf = (b: Uint8Array) =>
  new DataView(b.buffer, b.byteOffset, b.byteLength);
const readText = (b: Uint8Array) => utf8.decode(b);
const req = (b: Uint8Array | undefined, name: string) => {
  if (b === undefined) throw new RangeError(`${name} is missing`);
  return b;
};
const opt = <T>(b: Uint8Array | undefined, fn: (v: Uint8Array) => T) =>
  b === undefined ? undefined : fn(b);
const trimmed = (v: string | null | undefined) => v?.trim() || null;
const safeDecode = (v: string) => {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
};
// Re-wrap so Node Buffer views under jsdom pass @scure/base's instanceof check.
const encodeB64u = (b: Uint8Array) =>
  base64urlnopad.encode(new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
const readTlv = (bytes: Uint8Array, single: ReadonlyArray<number>) => {
  const view = viewOf(bytes);
  const values = new Map<number, Uint8Array[]>();
  for (let at = 0; at < bytes.length; ) {
    const tag = view.getUint8(at);
    const end = at + 3 + view.getUint16(at + 1);
    if (end > bytes.length) throw new RangeError("TLV overruns");
    const seen = values.get(tag) ?? [];
    if (seen.length > 0 && single.includes(tag))
      throw new RangeError(`TLV ${tag} repeats`);
    values.set(tag, [...seen, bytes.subarray(at + 3, end)]);
    at = end;
  }
  return {
    one: (t: number) => values.get(t)?.[0],
    all: (t: number) => values.get(t) ?? [],
  };
};
const readU8 = (v: Uint8Array) => {
  if (v.length !== 1) throw new RangeError("u8");
  return viewOf(v).getUint8(0);
};
const readU64 = (v: Uint8Array) => {
  if (v.length !== 8) throw new RangeError("u64");
  const n = viewOf(v).getBigUint64(0);
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError("u64");
  return Number(n);
};
const readTagTuple = (v: Uint8Array) => {
  const view = viewOf(v);
  const out: string[] = [];
  for (let at = 0; at < v.length; ) {
    const end = at + 1 + view.getUint8(at);
    if (end > v.length) throw new RangeError("tag tuple");
    out.push(readText(v.subarray(at + 1, end)));
    at = end;
  }
  if (out.length === 0) throw new RangeError("empty tag tuple");
  return out;
};
const nostrTarget = (pk: Uint8Array, relays: ReadonlyArray<string>) => {
  if (pk.length !== 32) throw new RangeError("nostr key");
  const payload =
    relays.length === 0
      ? pk
      : concatBytes(
          Uint8Array.of(0, 32),
          pk,
          ...relays.map((r) => {
            const b = utf8ToBytes(r);
            return concatBytes(Uint8Array.of(1, b.length), b);
          }),
        );
  return bech32.encode(
    relays.length === 0 ? "npub" : "nprofile",
    bech32.toWords(payload),
    false,
  );
};
const decodeCreqB = (text: string): Record<string, unknown> | null => {
  try {
    const { prefix, bytes } = bech32m.decodeToBytes(text);
    if (prefix !== "creqb") return null;
    const f = readTlv(bytes, [1, 2, 3, 4, 6, 8, 9, 11]);
    return {
      i: opt(f.one(1), readText),
      a: opt(f.one(2), readU64),
      u: opt(f.one(3), (v) =>
        v.length === 1 && v[0] === 0 ? "sat" : readText(v),
      ),
      s: opt(f.one(4), (v) => readU8(v) === 1),
      m: f.all(5).map(readText),
      d: opt(f.one(6), readText),
      t: f.all(7).map((v) => {
        const tf = readTlv(v, [1, 2]);
        const kind = readU8(req(tf.one(1), "transport kind"));
        const t = TRANSPORTS[kind] ?? String(kind);
        const target = req(tf.one(2), "transport target");
        const tags = tf.all(3).map(readTagTuple);
        if (t !== "nostr") return { t, a: readText(target), g: tags };
        const relays = tags.flatMap(([k, ...vals]) => (k === "r" ? vals : []));
        return {
          t,
          a: nostrTarget(target, relays),
          g: tags.filter(([k]) => k !== "r"),
        };
      }),
      nut10: opt(f.one(8), (v) => {
        const n = readTlv(v, [1, 2]);
        const k = readU8(req(n.one(1), "nut10 kind"));
        return {
          k: NUT10[k] ?? String(k),
          d: readText(req(n.one(2), "nut10 data")),
          t: n.all(3).map(readTagTuple),
        };
      }),
      mp: opt(f.one(9), (v) => readU8(v) === 1),
      sm: f.all(10).map((v) => {
        const m = readTlv(v, [1, 2]);
        return {
          mn: readText(req(m.one(1), "method name")),
          mf: opt(m.one(2), readU64),
        };
      }),
      nutroot: opt(f.one(11), (v) => ({
        k: hex.encode(req(readTlv(v, [1]).one(1), "nutroot key")),
      })),
    };
  } catch {
    return null;
  }
};
const S = Schema;
const optTags = S.optional(S.Array(S.Array(S.String)));
const Payload = S.Struct({
  a: S.optional(S.Number),
  d: S.optional(S.String),
  i: S.optional(S.String),
  m: S.optional(S.Array(S.String)),
  mp: S.optional(S.Boolean),
  sm: S.optional(S.Array(S.Struct({ mn: S.String, mf: S.optional(S.Number) }))),
  s: S.optional(S.Boolean),
  t: S.optional(S.Array(S.Struct({ t: S.String, a: S.String, g: optTags }))),
  u: S.optional(S.String),
  nut10: S.optional(S.Struct({ k: S.String, d: S.String, t: optTags })),
  nutroot: S.optional(S.Struct({ k: S.String })),
});
type Payload = typeof Payload.Type;
const isPayload = S.is(Payload);
export const PaymentRequestId = S.Trimmed.check(S.isNonEmpty()).pipe(
  S.brand("PaymentRequestId"),
);
export type PaymentRequestId = typeof PaymentRequestId.Type;
const isId = S.is(PaymentRequestId);
const idOrNull = (v: string | null | undefined): PaymentRequestId | null => {
  const t = trimmed(v);
  return t !== null && isId(t) ? t : null;
};
export interface NostrPaymentRequestArgs {
  readonly amount: number | null;
  readonly mintUrls: ReadonlyArray<string>;
  readonly recipientNprofile: string;
  readonly requestId: PaymentRequestId;
  readonly description?: string | null | undefined;
}
/** Encodes a single-use NUT-18 `creqA…` sat payment request over NIP-17 Nostr transport. */
export const encodeNostrPaymentRequest = (
  args: NostrPaymentRequestArgs,
): string => {
  const d = trimmed(args.description);
  const payload: Payload = {
    ...(args.amount === null ? {} : { a: args.amount }),
    u: "sat",
    s: true,
    m: [...new Set(args.mintUrls.flatMap((m) => trimmed(m) ?? []))],
    t: [{ t: "nostr", a: args.recipientNprofile, g: [["n", "17"]] }],
    i: args.requestId,
    ...(d === null ? {} : { d }),
  };
  return `${PREFIX}${encodeB64u(encode(payload))}`;
};
export interface PaymentRequestTransport {
  readonly type: string;
  readonly target: string;
  readonly tags: ReadonlyArray<ReadonlyArray<string>>;
}
export interface PaymentRequestLock {
  readonly kind: string;
  readonly data: string;
  readonly tags: ReadonlyArray<ReadonlyArray<string>>;
}
export interface PaymentRequestMethod {
  readonly method: string;
  readonly fee: number;
}
export interface DecodedPaymentRequest {
  readonly encoded: string;
  readonly amount: number | null;
  readonly unit: string | null;
  readonly singleUse: boolean | null;
  readonly mints: ReadonlyArray<string>;
  readonly mintsAdvisory: boolean;
  readonly methods: ReadonlyArray<PaymentRequestMethod>;
  readonly description: string | null;
  readonly id: PaymentRequestId | null;
  readonly transports: ReadonlyArray<PaymentRequestTransport>;
  readonly lock: PaymentRequestLock | null;
  readonly nutroot: boolean;
}
const decodeCreqA = (encoded: string): unknown => {
  if (!encoded.startsWith(PREFIX)) return null;
  try {
    return decode(
      base64urlnopad.decode(
        encoded
          .slice(PREFIX.length)
          .trim()
          .replace(/\+/g, "-")
          .replace(/\//g, "_")
          .replace(/=+$/, ""),
      ),
    );
  } catch {
    return null;
  }
};
/** Decodes a NUT-18 `creqA…` or NUT-26 `creqb1…` payment request; `null` otherwise. */
export const decodePaymentRequest = (
  value: string,
): DecodedPaymentRequest | null => {
  const encoded = value.trim();
  const d = decodeCreqA(encoded) ?? decodeCreqB(encoded);
  if (!isPayload(d)) return null;
  const mints = (d.m ?? []).flatMap((m) => trimmed(m) ?? []);
  return {
    encoded,
    amount: d.a ?? null,
    unit: trimmed(d.u)?.toLowerCase() ?? null,
    singleUse: d.s ?? null,
    mints,
    mintsAdvisory: d.mp === true && mints.length > 0,
    methods: (d.sm ?? []).map((m) => ({
      method: m.mn.trim().toLowerCase(),
      fee: Math.max(0, m.mf ?? 0),
    })),
    description: trimmed(d.d),
    id: idOrNull(d.i),
    transports: (d.t ?? []).map((t) => ({
      type: t.t.trim(),
      target: t.a.trim(),
      tags: t.g ?? [],
    })),
    lock: d.nut10
      ? {
          kind: d.nut10.k.trim(),
          data: d.nut10.d.trim(),
          tags: d.nut10.t ?? [],
        }
      : null,
    nutroot: d.nutroot !== undefined,
  };
};
export interface PaymentRequestPayload {
  readonly id?: PaymentRequestId | null | undefined;
  readonly memo?: string | null | undefined;
  readonly mint: string;
  readonly unit: string;
  readonly proofs: ReadonlyArray<{
    readonly id: string;
    readonly amount: number;
    readonly secret: string;
    readonly C: string;
  }>;
}
/** Encodes a NUT-18 payment payload as transport JSON. */
export const encodePaymentRequestPayload = (
  p: PaymentRequestPayload,
): string => {
  const memo = trimmed(p.memo);
  return JSON.stringify({
    ...(p.id ? { id: p.id } : {}),
    ...(memo === null ? {} : { memo }),
    mint: p.mint,
    unit: p.unit,
    proofs: p.proofs,
  });
};
const decodePayloadJson = S.decodeUnknownOption(
  S.fromJsonString(
    S.Struct({
      id: S.optional(S.String),
      memo: S.optional(S.String),
      mint: S.String,
      unit: S.String,
      proofs: S.NonEmptyArray(S.Struct({ amount: S.Number, secret: S.String })),
    }),
  ),
);
export interface PaymentRequestPayloadSummary {
  readonly requestId: PaymentRequestId | null;
  readonly mint: string;
  readonly unit: string;
  readonly memo: string | null;
  readonly amount: number;
}
/** Decodes a NUT-18 JSON payment payload summary; `null` for anything else. */
export const decodePaymentRequestPayload = (
  text: string,
): PaymentRequestPayloadSummary | null => {
  const t = text.trim();
  if (!t.startsWith("{")) return null;
  return Option.match(decodePayloadJson(t), {
    onNone: () => null,
    onSome: (p) => ({
      requestId: idOrNull(p.id),
      mint: p.mint.trim(),
      unit: p.unit.trim().toLowerCase(),
      memo: trimmed(p.memo),
      amount: p.proofs.reduce((s, pr) => s + pr.amount, 0),
    }),
  });
};
export interface Bip321Parsed {
  address: string | null;
  amountBtc: number | null;
  amountSat: number | null;
  creq: string | null;
  extensions: Record<string, string>;
  label: string | null;
  lightning: string | null;
  lnAddress: string | null;
  lno: string | null;
  lnurl: string | null;
  message: string | null;
}
/** Parses a BIP 321 / BIP 21 `bitcoin:` URI; returns `null` otherwise. */
export const parseBip321Uri = (input: string): Bip321Parsed | null => {
  const value = input.trim();
  if (!/^bitcoin:/i.test(value)) return null;
  const body = value.slice(8);
  const qIdx = body.indexOf("?");
  const address = (qIdx >= 0 ? body.slice(0, qIdx) : body).trim() || null;
  const params = new URLSearchParams(qIdx >= 0 ? body.slice(qIdx + 1) : "");
  const get = (k: string) => {
    const raw = params.get(k);
    return raw === null ? null : safeDecode(raw).trim() || null;
  };
  const lnRaw = get("lightning");
  const btc = Number(get("amount") ?? NaN);
  const amountBtc = Number.isFinite(btc) ? btc : null;
  const lnAddress = address && isLightningAddress(address) ? address : null;
  const extensions: Record<string, string> = {};
  for (const [k, raw] of params.entries())
    if (!RESERVED.has(k.toLowerCase())) extensions[k] = safeDecode(raw);
  return {
    address: lnAddress ? null : address,
    amountBtc,
    amountSat:
      amountBtc !== null && amountBtc >= 0 ? Math.round(amountBtc * 1e8) : null,
    creq: get("creq"),
    extensions,
    label: get("label"),
    lightning: lnRaw ? stripLightningPrefix(lnRaw) : null,
    lnAddress,
    lno: get("lno"),
    lnurl: get("lnurl"),
    message: get("message"),
  };
};
/** Builds `bitcoin:?lightning=...&creq=...`, omitting empty legs. */
export const buildBip321PaymentUri = (args: {
  creq?: string | null;
  lightning?: string | null;
}): string | null => {
  const params = new URLSearchParams();
  const [ln, creq] = [(args.lightning ?? "").trim(), (args.creq ?? "").trim()];
  if (ln) params.set("lightning", stripLightningPrefix(ln));
  if (creq) params.set("creq", creq);
  const q = params.toString();
  return q ? `bitcoin:?${q}` : null;
};
export interface Bip321PayableLeg {
  kind: "cashu-request" | "lightning" | "lnurl" | "ln-address";
  value: string;
}
export interface PickBip321PayableLegOptions {
  readonly canPayCashuRequest?: (creq: string) => boolean;
}
/** Picks the best payable rail from a parsed BIP 321 URI. */
export const pickBip321PayableLeg = (
  p: Bip321Parsed,
  { canPayCashuRequest = () => true }: PickBip321PayableLegOptions = {},
): Bip321PayableLeg | null => {
  const creq: Bip321PayableLeg | null =
    p.creq && /^creq(A|b1)/i.test(p.creq)
      ? { kind: "cashu-request", value: p.creq }
      : null;
  if (creq && canPayCashuRequest(creq.value)) return creq;
  if (p.lightning && /^(lnbc|lntb|lnbcrt)/i.test(p.lightning))
    return { kind: "lightning", value: p.lightning };
  if (p.lnurl) return { kind: "lnurl", value: p.lnurl };
  if (p.lnAddress) return { kind: "ln-address", value: p.lnAddress };
  return creq;
};
export const isAllowedPaymentRequestPostUrl = (
  url: string,
  options: { readonly allowHttp: boolean },
): boolean => {
  try {
    const { protocol } = new URL(url);
    return protocol === "https:" || (protocol === "http:" && options.allowHttp);
  } catch {
    return false;
  }
};
export interface PostPaymentRequestPayloadArgs {
  readonly url: string;
  readonly payload: PaymentRequestPayload;
  readonly allowHttp?: boolean;
  readonly fetch?: typeof globalThis.fetch;
}
export type PostPaymentRequestPayloadOutcome =
  | { readonly _tag: "Delivered" }
  | { readonly _tag: "InsecureUrl" }
  | { readonly _tag: "HttpError"; readonly status: number }
  | { readonly _tag: "NetworkError"; readonly detail: string };
export const postPaymentRequestPayload = async ({
  url,
  payload,
  allowHttp = false,
  fetch: send = globalThis.fetch,
}: PostPaymentRequestPayloadArgs): Promise<PostPaymentRequestPayloadOutcome> => {
  if (!isAllowedPaymentRequestPostUrl(url, { allowHttp }))
    return { _tag: "InsecureUrl" };
  try {
    const res = await send(new URL(url).toString(), {
      method: "POST",
      cache: "no-store",
      credentials: "omit",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      mode: "cors",
      body: encodePaymentRequestPayload(payload),
    });
    return res.ok
      ? { _tag: "Delivered" }
      : { _tag: "HttpError", status: res.status };
  } catch (err) {
    return {
      _tag: "NetworkError",
      detail: err instanceof Error ? err.message : String(err),
    };
  }
};
