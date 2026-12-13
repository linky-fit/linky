import { parseTokenText } from "@linky-fit/linkshu";
import { decodeBankPaymentOffer } from "@linky-fit/proxy-payment";
import type { I18nKey } from "../i18n/index";
import { boundedMemo } from "../utils/boundedMemo";
import { isHiddenTestMint } from "../utils/mint";
import { parsePrivateImageMessage } from "./privateImageMessage";
import { extractCashuTokenFromText, tokenProofsKey } from "./tokenText";
export const readCashuTokenMemo = (t: string): string | null =>
  (parseTokenText(t)?.memo ?? "").trim() || null;
export const getMintDisplay = (m: string | null | undefined): string | null => {
  const t = (m ?? "").trim();
  if (!t) return null;
  try {
    return new URL(t).host;
  } catch {
    return t;
  }
};
const tokenIn = boundedMemo((text: string) => {
  if (decodeBankPaymentOffer(text) || parsePrivateImageMessage(text))
    return null;
  const tokenRaw = extractCashuTokenFromText(text);
  const parsed = tokenRaw ? parseTokenText(tokenRaw) : null;
  return parsed && tokenRaw ? { parsed, tokenRaw } : null;
}, 5_000);
export const getCashuTokenMessageInfo = (
  text: string,
  taken: ReadonlySet<string> = new Set(),
  allowTest = true,
  claims: ReadonlyMap<string, boolean> = new Map(),
  received: ReadonlySet<string> = new Set(),
) => {
  const tok = tokenIn(text);
  if (!tok) return null;
  const { parsed: p, tokenRaw } = tok;
  const k = tokenProofsKey(tokenRaw) ?? "";
  const cl = claims.get(k);
  const sent: "claimed" | "unclaimed" | null =
    cl === undefined ? null : cl ? "claimed" : "unclaimed";
  return {
    tokenRaw,
    memo: (p.memo ?? "").trim() || null,
    mintDisplay: getMintDisplay(p.mint),
    mintUrl: p.mint,
    amount: p.amount,
    unit: p.unit,
    isHiddenTestMint: isHiddenTestMint(p.mint, allowTest),
    isValid: !taken.has(k),
    received: received.has(k),
    sent,
  };
};
export type CashuTokenMessageInfo = NonNullable<
  ReturnType<typeof getCashuTokenMessageInfo>
>;
export const cashuTokenStateKey = (
  i: CashuTokenMessageInfo,
  out: boolean,
): I18nKey | null => {
  const own = out ? i.sent : null;
  if (own === "claimed") return "cashuTokenClaimed";
  if (own !== null || i.isValid) return null;
  return !out && i.received ? "cashuAccepted" : "cashuInvalid";
};
