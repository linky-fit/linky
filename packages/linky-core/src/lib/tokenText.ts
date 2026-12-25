import {
  extractTokenText,
  parseTokenText,
  tokenProofSecrets,
} from "@linky-fit/linkshu";
import {
  decodeBankPaymentOffer,
  isBankPaymentPayload,
} from "@linky-fit/proxy-payment";

/** linkshu's `extractTokenText` behind a bank-payment-payload exclusion. */
export const extractCashuTokenFromText = (text: string): string | null => {
  const raw = text.trim();
  if (!raw) return null;
  if (isBankPaymentPayload(raw) || decodeBankPaymentOffer(raw)) {
    return null;
  }
  return extractTokenText(raw);
};

export const isStandaloneCashuTokenMessage = (text: string): boolean =>
  parseTokenText(text) !== null;

const proofsKeys = new Map<string, string>();

/** Names a token by its proofs, so the same proofs match as v3, v4 or a NUT-18 payload. */
export const tokenProofsKey = (text: string): string | null => {
  const known = proofsKeys.get(text);
  if (known !== undefined) return known;
  const secrets = tokenProofSecrets(text);
  if (secrets === null) return null;
  const key = [...secrets].sort().join(" ");
  proofsKeys.set(text, key);
  return key;
};
