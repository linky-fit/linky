import {
  Amount as CA,
  getDecodedToken,
  getEncodedToken,
  getTokenMetadata,
  type Proof as CashuProof,
} from "@cashu/cashu-ts";
import { base64urlnopad } from "@scure/base";
import { decode as decodeCbor } from "cbor-x";
import { Option, Schema } from "effect";
import * as D from "../domain";

export class Proof extends Schema.Class<Proof>("Proof")({
  id: D.KeysetId,
  amount: D.Amount,
  secret: Schema.NonEmptyString,
  C: Schema.String.check(Schema.isPattern(/^(?:[0-9a-f]{2})+$/i)),
}) {}
export class DecodedToken extends Schema.Class<DecodedToken>("DecodedToken")({
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
  memo: Schema.NullOr(Schema.String),
  proofs: Schema.NonEmptyArray(Proof),
}) {}
export class ParsedToken extends Schema.Class<ParsedToken>("ParsedToken")({
  amount: D.Amount,
  mint: Schema.NullOr(D.MintUrl),
  unit: Schema.NullOr(D.CurrencyUnit),
  memo: Schema.NullOr(Schema.String),
}) {}
const QKEYS = ["token", "cashu", "cashutoken", "cashu_token", "t"];
type JsonRec = Record<string, unknown>;
const isRec = (v: unknown): v is JsonRec =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const trim = (v: unknown) =>
  typeof v === "string" && v.trim() ? v.trim() : null;
const parseJson = (s: string): unknown => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};
const decUri = (v: string) => {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
};
const isV4Proofs = Schema.is(
  Schema.Struct({
    t: Schema.Array(
      Schema.Struct({ p: Schema.Array(Schema.Struct({ s: Schema.String })) }),
    ),
  }),
);
const decAmt = Schema.decodeUnknownOption(D.Amount);
const decUnit = Schema.decodeUnknownOption(D.CurrencyUnit);
const decTok = Schema.decodeUnknownOption(DecodedToken);
const decProofs = Schema.decodeUnknownOption(Schema.Array(Proof));
const b64uUtf8 = (s: string) => {
  try {
    return new TextDecoder().decode(
      base64urlnopad.decode(
        s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, ""),
      ),
    );
  } catch {
    return null;
  }
};
const isLegProof = (v: unknown): v is JsonRec =>
  isRec(v) &&
  trim(v.secret) !== null &&
  trim(v.C) !== null &&
  trim(v.id) !== null &&
  typeof v.amount === "number" &&
  Number.isFinite(v.amount);
const flattenLeg = (v: unknown): JsonRec[] | null => {
  if (!Array.isArray(v) || v.length === 0) return null;
  const out: JsonRec[] = [];
  const walk = (el: unknown): boolean =>
    isLegProof(el) ? (out.push(el), true) : Array.isArray(el) && el.every(walk);
  return v.every(walk) ? out : null;
};
const legacyToV3 = (raw: string) => {
  if (!raw.startsWith("{")) return null;
  const p = parseJson(raw);
  if (!isRec(p)) return null;
  const [mint, unit, proofs] = [
    trim(p.mint),
    trim(p.unit),
    flattenLeg(p.proofs),
  ];
  if (!mint || !proofs?.length) return null;
  const json = JSON.stringify({
    token: [{ mint, proofs }],
    ...(unit ? { unit } : {}),
  });
  return `cashuA${base64urlnopad.encode(new TextEncoder().encode(json))}`;
};
// Hand-parsed so full v2 keyset ids in v3 JSON stay decodable without mint keysets.
const decodeV3 = (payload: string): DecodedToken | null => {
  const json = b64uUtf8(payload);
  const p = json === null ? null : parseJson(json);
  if (!isRec(p) || !Array.isArray(p.token) || p.token.length !== 1) return null;
  const e = p.token[0];
  const mint =
    isRec(e) && typeof e.mint === "string" ? D.parseMintUrl(e.mint) : null;
  return mint === null || !isRec(e)
    ? null
    : Option.getOrNull(
        decTok({
          mint,
          unit: trim(p.unit) ?? "sat",
          memo: typeof p.memo === "string" ? p.memo : null,
          proofs: e.proofs,
        }),
      );
};
/** Normalizes any supported token encoding (including legacy JSON) to token text. */
export const normalizeTokenText = (raw: string): D.TokenText | null => {
  const t = raw.trim();
  if (!t) return null;
  if (t.startsWith("cashu")) return /\s/.test(t) ? null : D.TokenText.make(t);
  const leg = legacyToV3(t);
  return leg === null ? null : D.TokenText.make(leg);
};
/** Summary metadata (amount, mint, unit, memo) without exposing proofs. */
export const parseTokenText = (raw: string): ParsedToken | null => {
  const text = normalizeTokenText(raw);
  if (!text) return null;
  try {
    const m = getTokenMetadata(text);
    const amount = decAmt(m.amount.toNumber());
    if (amount._tag === "None") return null;
    return new ParsedToken({
      amount: amount.value,
      mint: D.parseMintUrl(m.mint),
      unit: Option.getOrNull(decUnit(m.unit)),
      memo: m.memo ?? null,
    });
  } catch {
    return null;
  }
};
const plainProof = (p: CashuProof): unknown => ({
  id: p.id,
  amount: p.amount.toNumber(),
  secret: p.secret,
  C: p.C,
});
/** Full decode; `null` for malformed, proof-less, or multi-mint tokens. */
export const decodeTokenText = (
  raw: string,
  keysetIds: readonly string[] = [],
): DecodedToken | null => {
  const text = normalizeTokenText(raw);
  if (!text) return null;
  if (text.startsWith("cashuA")) return decodeV3(text.slice(6));
  try {
    const t = getDecodedToken(text, keysetIds);
    const mint = D.parseMintUrl(t.mint);
    return mint === null
      ? null
      : Option.getOrNull(
          decTok({
            mint,
            unit: t.unit ?? "sat",
            memo: t.memo ?? null,
            proofs: t.proofs.map(plainProof),
          }),
        );
  } catch {
    return null;
  }
};
/** Proof secrets of a token without requiring mint keysets; `null` if not a token. */
export const tokenProofSecrets = (raw: string): ReadonlySet<string> | null => {
  const text = normalizeTokenText(raw);
  if (!text) return null;
  if (text.startsWith("cashuA")) {
    const t = decodeV3(text.slice(6));
    return t && new Set(t.proofs.map((p) => p.secret));
  }
  if (!text.startsWith("cashuB")) return null;
  try {
    const d: unknown = decodeCbor(
      base64urlnopad.decode(text.slice(6).replace(/=+$/, "")),
    );
    if (!isV4Proofs(d)) return null;
    const secs = d.t.flatMap((e) => e.p.map((p) => p.s));
    return secs.length === 0 ? null : new Set(secs);
  } catch {
    return null;
  }
};
/** Canonical v4 encoding. */
export const encodeToken = (t: DecodedToken): D.TokenText =>
  D.TokenText.make(
    getEncodedToken({
      mint: t.mint,
      unit: t.unit,
      proofs: t.proofs.map((p) => ({
        id: p.id,
        amount: CA.from(p.amount),
        secret: p.secret,
        C: p.C,
      })),
      ...(t.memo === null ? {} : { memo: t.memo }),
    }),
  );
type EncodeArgs<P> = {
  readonly mint: D.MintUrl;
  readonly unit: D.CurrencyUnit;
  readonly memo: string | null;
  readonly proofs: ReadonlyArray<P>;
};
const encodeVal = (args: EncodeArgs<unknown>) => {
  const d = Option.getOrNull(decTok(args));
  return d
    ? {
        tokenText: encodeToken(d),
        proofs: d.proofs,
        amount: D.Amount.make(d.proofs.reduce((s, p) => s + p.amount, 0)),
      }
    : null;
};
export const encodeCashuProofs = (args: EncodeArgs<CashuProof>) =>
  encodeVal({ ...args, proofs: args.proofs.map(plainProof) });
export const encodeProofs = (args: EncodeArgs<Proof>) => encodeVal(args);
export const toDomainProofs = (
  ps: ReadonlyArray<CashuProof>,
): ReadonlyArray<Proof> | null =>
  Option.getOrNull(decProofs(ps.map(plainProof)));
const tryTok = (v: string): D.TokenText | null => {
  const c = v.trim();
  const n = c ? normalizeTokenText(c.replace(/^cashu/i, "cashu")) : null;
  return n && parseTokenText(n) ? n : null;
};
const findPat = (v: string): D.TokenText | null => {
  const direct = tryTok(v);
  if (direct) return direct;
  for (const m of v.matchAll(/cashu[0-9A-Za-z_-]+={0,2}/gi)) {
    const f = tryTok(m[0]);
    if (f) return f;
  }
  return null;
};
const searchTok = (value: string): D.TokenText | null => {
  const s = value
    .trim()
    .replace(/^(web\+)?cashu:(\/\/)?/i, "")
    .replace(/^(nostr|lightning):/i, "")
    .trim();
  if (!s) return null;
  const direct =
    findPat(s) ?? (/\s/.test(s) ? findPat(s.replace(/\s+/g, "")) : null);
  if (direct) return direct;
  const cands: Array<string | null> = [];
  const qIdx = s.indexOf("?");
  if (qIdx >= 0 && qIdx < s.length - 1) {
    const params = new URLSearchParams(s.slice(qIdx + 1));
    cands.push(...QKEYS.map((k) => params.get(k)));
  }
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      cands.push(
        u.hash.replace(/^#/, ""),
        u.host.trim(),
        ...u.pathname.split("/"),
      );
    } catch {
      // Not a URL.
    }
  }
  cands.push(s.match(/"token"\s*:\s*"([^"]+)"/i)?.[1] ?? null);
  for (const item of cands) {
    const f = item ? searchTok(decUri(item)) : null;
    if (f) return f;
  }
  const [a, b] = [s.indexOf("{"), s.lastIndexOf("}")];
  return a >= 0 && b > a ? tryTok(s.slice(a, b + 1)) : null;
};
/** Extracts a Cashu token from arbitrary text, schemes, URLs, or legacy JSON. */
export const extractTokenText = (text: string): D.TokenText | null => {
  const raw = text.trim();
  if (!raw) return null;
  return (
    searchTok(raw) ??
    (/%[0-9A-Fa-f]{2}/.test(raw) ? searchTok(decUri(raw)) : null)
  );
};
