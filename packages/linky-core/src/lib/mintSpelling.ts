import { normalizeMintUrl } from "../utils/mint";
export const storedMintSpelling = (
  balances: ReadonlyArray<{ readonly mint: string; readonly amount: number }>,
  mint: string,
): string => {
  const key = normalizeMintUrl(mint);
  return (
    balances
      .filter((e) => e.amount > 0 && normalizeMintUrl(e.mint) === key)
      .sort((a, b) => b.amount - a.amount)[0]?.mint ?? mint
  );
};
export const isSpellingOf = (
  mint: string | null,
): ((stored: string) => boolean) => {
  const key = normalizeMintUrl(mint);
  return (stored) => key !== "" && normalizeMintUrl(stored) === key;
};
