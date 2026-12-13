import {
  Amount as CA,
  getDecodedToken,
  getEncodedToken,
  getTokenMetadata,
  type Proof as CashuProof,
} from "@cashu/cashu-ts";
import { base64urlnopad } from "@scure/base";
import { decode as decodeCbor } from "cbor-x";
import { Option, Schema as S } from "effect";
import * as D from "./domain";

export class Proof extends S.Class<Proof>("Proof")({
  id: D.KeysetId,
  amount: D.Amount,
  secret: S.NonEmptyString,
  C: S.String.check(S.isPattern(/^(?:[0-9a-f]{2})+$/i)),
}) {}
export class DecodedToken extends S.Class<DecodedToken>("DecodedToken")({
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
  memo: S.NullOr(S.String),
  proofs: S.NonEmptyArray(Proof),
}) {}
export class ParsedToken extends S.Class<ParsedToken>("ParsedToken")({
  amount: D.Amount,
  mint: S.NullOr(D.MintUrl),
  unit: S.NullOr(D.CurrencyUnit),
  memo: S.NullOr(S.String),
}) {}
const QKEYS = ["token", "cashu", "cashutoken", "cashu_token", "t"];
type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const trim = (v: unknown) =>
  typeof v === "string" && v.trim() ? v.trim() : null;
const tryOr = <T>(fn: () => T, fallback: T): T => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};
const isV4 = S.is(
  S.Struct({ t: S.Array(S.Struct({ p: S.Array(S.Struct({ s: S.String })) })) }),
);
const decAmt = S.decodeUnknownOption(D.Amount);
const decUnit = S.decodeUnknownOption(D.CurrencyUnit);
const decTok = S.decodeUnknownOption(DecodedToken);
const decB64u = (s: string) =>
  base64urlnopad.decode(
    s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, ""),
  );
const flattenLeg = (v: unknown): Rec[] | null => {
  if (!Array.isArray(v) || v.length === 0) return null;
  const out: Rec[] = [];
  const walk = (el: unknown): boolean =>
    isRec(el) &&
    trim(el.secret) !== null &&
    trim(el.C) !== null &&
    trim(el.id) !== null &&
    typeof el.amount === "number" &&
    Number.isFinite(el.amount)
      ? (out.push(el), true)
      : Array.isArray(el) && el.every(walk);
  return v.every(walk) ? out : null;
};
const legacyToV3 = (raw: string) => {
  const p = raw.startsWith("{")
    ? tryOr<unknown>(() => JSON.parse(raw), null)
    : null;
  if (!isRec(p)) return null;
  const [mint, unit, proofs] = [
    trim(p.mint),
    trim(p.unit),
    flattenLeg(p.proofs),
  ];
  if (!mint || !proofs?.length) return null;
  const payload = JSON.stringify({
    token: [{ mint, proofs }],
    ...(unit ? { unit } : {}),
  });
  return `cashuA${base64urlnopad.encode(new TextEncoder().encode(payload))}`;
};
// Hand-parsed so full v2 keyset ids in v3 JSON stay decodable without mint keysets.
const decodeV3 = (payload: string): DecodedToken | null => {
  const p = tryOr<unknown>(
    () => JSON.parse(new TextDecoder().decode(decB64u(payload))),
    null,
  );
  if (!isRec(p) || !Array.isArray(p.token) || p.token.length !== 1) return null;
  const e = p.token[0];
  const mint =
    isRec(e) && typeof e.mint === "string" ? D.parseMintUrl(e.mint) : null;
  return !mint || !isRec(e)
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
  return leg ? D.TokenText.make(leg) : null;
};
/** Summary metadata (amount, mint, unit, memo) without exposing proofs. */
export const parseTokenText = (raw: string): ParsedToken | null => {
  const text = normalizeTokenText(raw);
  return !text
    ? null
    : tryOr(() => {
        const m = getTokenMetadata(text);
        const amount = decAmt(m.amount.toNumber());
        return amount._tag === "None"
          ? null
          : new ParsedToken({
              amount: amount.value,
              mint: D.parseMintUrl(m.mint),
              unit: Option.getOrNull(decUnit(m.unit)),
              memo: m.memo ?? null,
            });
      }, null);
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
  return tryOr(() => {
    const t = getDecodedToken(text, keysetIds);
    const mint = D.parseMintUrl(t.mint);
    return mint
      ? Option.getOrNull(
          decTok({
            mint,
            unit: t.unit ?? "sat",
            memo: t.memo ?? null,
            proofs: t.proofs.map(plainProof),
          }),
        )
      : null;
  }, null);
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
  return tryOr(() => {
    const d: unknown = decodeCbor(decB64u(text.slice(6)));
    if (!isV4(d)) return null;
    const secs = d.t.flatMap((e) => e.p.map((p) => p.s));
    return secs.length === 0 ? null : new Set(secs);
  }, null);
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
const tryTok = (v: string): D.TokenText | null => {
  const c = v.trim();
  const n = c ? normalizeTokenText(c.replace(/^cashu/i, "cashu")) : null;
  return n && parseTokenText(n) ? n : null;
};
const findPat = (v: string): D.TokenText | null => {
  const d = tryTok(v);
  if (d) return d;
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
    const p = new URLSearchParams(s.slice(qIdx + 1));
    cands.push(...QKEYS.map((k) => p.get(k)));
  }
  if (/^https?:\/\//i.test(s))
    tryOr(() => {
      const u = new URL(s);
      cands.push(
        u.hash.replace(/^#/, ""),
        u.host.trim(),
        ...u.pathname.split("/"),
      );
    }, undefined);
  cands.push(s.match(/"token"\s*:\s*"([^"]+)"/i)?.[1] ?? null);
  for (const item of cands) {
    const f = item
      ? searchTok(tryOr(() => decodeURIComponent(item), item))
      : null;
    if (f) return f;
  }
  const [a, b] = [s.indexOf("{"), s.lastIndexOf("}")];
  return a >= 0 && b > a ? tryTok(s.slice(a, b + 1)) : null;
};
/** Extracts a Cashu token from arbitrary text, schemes, URLs, or legacy JSON. */
export const extractTokenText = (text: string): D.TokenText | null => {
  const raw = text.trim();
  return !raw
    ? null
    : (searchTok(raw) ??
        (/%[0-9A-Fa-f]{2}/.test(raw)
          ? searchTok(tryOr(() => decodeURIComponent(raw), raw))
          : null));
};
