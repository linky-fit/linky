import { parseTokenText } from "@linky-fit/linkshu";

const sumTokenAmounts = (tokens: readonly string[]): number | null => {
  let sum = 0;
  for (const token of tokens) {
    const parsed = parseTokenText(token);
    if (!parsed) return null;
    sum += parsed.amount;
  }
  return sum;
};

export const calculateTransactionHistoryFee = ({
  amount,
  fallbackFee,
  gainedTokens,
  usedTokens,
}: {
  amount: number | null;
  fallbackFee: number | null;
  gainedTokens: readonly string[];
  usedTokens: readonly string[];
}): number | null => {
  if (
    amount === null ||
    !Number.isFinite(amount) ||
    amount < 0 ||
    usedTokens.length === 0
  )
    return fallbackFee;
  const used = sumTokenAmounts(usedTokens);
  const gained = gainedTokens.length > 0 ? sumTokenAmounts(gainedTokens) : 0;
  if (used === null || gained === null) return fallbackFee;
  const fee = used - Math.trunc(amount) - gained;
  return fee >= 0 ? fee : fallbackFee;
};
