import type { MintUrl } from "../domain/primitives";

export interface PlanSendMintArgs {
  /** Per-mint balances, as `Tokens.balances.perMint` reports them. */
  readonly balances: ReadonlyArray<{
    readonly mint: MintUrl;
    readonly amount: number;
  }>;
  readonly amount: number;
  /**
   * Whether `mint` is the wallet's default mint, spent from last. It should
   * match every spelling the default mint's funds are stored under.
   */
  readonly isPreferredMint?: (mint: MintUrl) => boolean;
}

/**
 * Every mint whose balance covers a send or melt of `amount`, in the order
 * to spend from: the other mints largest balance first, then the preferred
 * mint. Fees are not counted: a mint that cannot pay them on top fails with
 * `InsufficientFunds`, and the next one can take the payment. Empty when
 * `amount` is not positive; a payment never splits across mints.
 */
export const rankSendMints = ({
  balances,
  amount,
  isPreferredMint = () => false,
}: PlanSendMintArgs): ReadonlyArray<MintUrl> => {
  if (!Number.isFinite(amount) || amount <= 0) return [];
  return balances
    .filter((balance) => balance.amount >= amount)
    .sort((a, b) =>
      isPreferredMint(a.mint) !== isPreferredMint(b.mint)
        ? isPreferredMint(a.mint)
          ? 1
          : -1
        : b.amount - a.amount,
    )
    .map((balance) => balance.mint);
};

/** The first mint of `rankSendMints`; null when no single mint covers `amount`. */
export const planSendMint = (args: PlanSendMintArgs): MintUrl | null =>
  rankSendMints(args)[0] ?? null;
