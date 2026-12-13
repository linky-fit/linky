import { NonNegativeAmount, WalletBalances } from "@linky-fit/linkshu";
import { isHiddenTestMint, isTestMintUrl } from "../utils/mint";
export const allowTestMintsByDefault = (
  isDev: boolean,
  mainMintUrl: string,
): boolean => isDev || isTestMintUrl(mainMintUrl);
export const resolveAllowTestMints = (
  stored: boolean | null,
  buildDefault: boolean,
): boolean => stored ?? buildDefault;
export const withoutHiddenTestMints = <T extends { readonly mint: string }>(
  items: ReadonlyArray<T>,
  allowTestMints: boolean,
): ReadonlyArray<T> =>
  allowTestMints
    ? items
    : items.filter((i) => !isHiddenTestMint(i.mint, allowTestMints));
export const visibleWalletBalances = (
  balances: WalletBalances,
  allowTestMints: boolean,
): WalletBalances => {
  const perMint = withoutHiddenTestMints(balances.perMint, allowTestMints);
  if (perMint === balances.perMint) return balances;
  const amounts = perMint.map((b) => b.amount);
  return new WalletBalances({
    total: NonNegativeAmount.make(amounts.reduce((s, a) => s + a, 0)),
    spendable: NonNegativeAmount.make(Math.max(0, ...amounts)),
    perMint,
  });
};
