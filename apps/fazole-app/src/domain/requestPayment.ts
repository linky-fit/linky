import type { MintUrl } from "@linky-fit/linkshu";

/** A mint the wallet holds sats at. */
export interface HeldMint {
  readonly mint: MintUrl;
  readonly sats: number;
  /** NUT-02 input fee per thousand proofs; `null` when unknown. */
  readonly inputFeePpk: number | null;
}

/** How the wallet pays a NUT-18 request of a fixed amount. */
export type RequestPaymentPlan =
  /** A held mint covers it; `methodFee` is the request's `mf`, owed for paying from outside its mints. */
  | {
      readonly kind: "direct";
      readonly mint: MintUrl;
      readonly methodFee: number;
      /** The most it costs on top of the amount. */
      readonly feeSats: number;
    }
  /** No held mint the request accepts covers it: Lightning moves the sats into `targetMint` first. */
  | {
      readonly kind: "lightning";
      readonly targetMint: MintUrl;
      /** Held mints that may fund the move, richest first. */
      readonly sources: readonly HeldMint[];
    }
  | { readonly kind: "insufficient" };

const sameMint = (a: string, b: string) =>
  a.trim().replace(/\/+$/, "").toLowerCase() ===
  b.trim().replace(/\/+$/, "").toLowerCase();

/**
 * Allowance for the NUT-02 input fees of paying `amount`: the payer's send
 * swap and the payee's redemption, which NUT-18 puts on the payer. Each
 * side spends at most one proof per bit of the amount, plus one for the fee.
 */
export const requestFeeAllowance = (
  inputFeePpk: number | null,
  amount: number,
): number => {
  if (inputFeePpk === null || inputFeePpk <= 0) return 0;
  const proofs = Math.trunc(amount).toString(2).length + 1;
  return 2 * Math.ceil((inputFeePpk * proofs) / 1000);
};

/**
 * Picks the mint that pays `amount`: a held mint the request lists, then,
 * when its mints are only preferred (`mp`) or it lists none, any held mint
 * with the request's `mf` added; otherwise a Lightning move into the first
 * mint the request lists.
 */
export const planRequestPayment = ({
  amount,
  acceptedMints,
  mintsAdvisory,
  outsideMintFee,
  held,
  targetMint,
}: {
  readonly amount: number;
  /** The request's `m`; empty accepts any mint. */
  readonly acceptedMints: readonly string[];
  readonly mintsAdvisory: boolean;
  readonly outsideMintFee: number;
  readonly held: readonly HeldMint[];
  /** The first of `acceptedMints` a move can go to; `null` when none is a valid mint url. */
  readonly targetMint: MintUrl | null;
}): RequestPaymentPlan => {
  const anyMint = acceptedMints.length === 0;
  const listed = (mint: string) =>
    acceptedMints.some((accepted) => sameMint(accepted, mint));
  const richestFirst = [...held].sort((a, b) => b.sats - a.sats);
  const direct = (candidates: readonly HeldMint[], methodFee: number) =>
    candidates
      .map((entry) => ({
        entry,
        methodFee,
        feeSats: methodFee + requestFeeAllowance(entry.inputFeePpk, amount),
      }))
      .find(({ entry, feeSats }) => entry.sats >= amount + feeSats);
  const found =
    direct(
      richestFirst.filter((entry) => anyMint || listed(entry.mint)),
      anyMint ? outsideMintFee : 0,
    ) ??
    (mintsAdvisory
      ? direct(
          richestFirst.filter((entry) => !listed(entry.mint)),
          outsideMintFee,
        )
      : undefined);
  if (found !== undefined) {
    return {
      kind: "direct",
      mint: found.entry.mint,
      methodFee: found.methodFee,
      feeSats: found.feeSats,
    };
  }
  if (targetMint === null) return { kind: "insufficient" };
  const sources = richestFirst.filter(
    (entry) => entry.sats > amount && !sameMint(entry.mint, targetMint),
  );
  return sources.length === 0
    ? { kind: "insufficient" }
    : { kind: "lightning", targetMint, sources };
};
