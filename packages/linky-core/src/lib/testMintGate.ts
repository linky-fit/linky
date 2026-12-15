import {
  type MintUrl,
  NonNegativeAmount,
  WalletBalances,
} from "@linky-fit/linkshu";
import {
  isHiddenTestMint,
  isTestMintUrl,
  normalizeMintUrl,
} from "../utils/mint";

/** A build whose own main mint is a test mint would otherwise hide it and fall back to a production mint. */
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
    : items.filter((item) => !isHiddenTestMint(item.mint, allowTestMints));

/** Balances from eligible mints; `spendable` stays the largest single-mint amount. */
export const visibleWalletBalances = (
  balances: WalletBalances,
  allowTestMints: boolean,
  trusted?: readonly string[],
): WalletBalances => {
  const visible = withoutHiddenTestMints(balances.perMint, allowTestMints);
  const perMint = trusted
    ? visible.filter(({ mint }) => trusted.includes(normalizeMintUrl(mint)))
    : visible;
  return withMints(balances, perMint);
};

/** A manual source binds both the quote and every payment attempt to that exact proof store. */
export const paymentBalances = (
  balances: WalletBalances,
  sourceMint?: MintUrl,
): WalletBalances =>
  sourceMint === undefined
    ? balances
    : withMints(
        balances,
        balances.perMint.filter(({ mint }) => mint === sourceMint),
      );

const withMints = (
  balances: WalletBalances,
  perMint: WalletBalances["perMint"],
): WalletBalances => {
  if (perMint === balances.perMint) return balances;
  const amounts = perMint.map((balance) => balance.amount);
  return new WalletBalances({
    total: NonNegativeAmount.make(amounts.reduce((sum, a) => sum + a, 0)),
    spendable: NonNegativeAmount.make(Math.max(0, ...amounts)),
    perMint,
  });
};
