import { splitAmount, type Keyset } from "@cashu/cashu-ts";
import type { LoadedWallet } from "./WalletInstances";

/** The keyset the wallet signs new outputs with. */
const boundKeyset = (wallet: LoadedWallet): Keyset | undefined =>
  wallet.keyChain.getKeysets().find((keyset) => keyset.id === wallet.keysetId);

/** Fee of the bound keyset (NUT-02: an omitted fee is 0); null without one. */
export const boundKeysetInputFeePpk = (wallet: LoadedWallet): number | null =>
  boundKeyset(wallet)?.fee ?? null;

/** NUT-02: the fee of a swap is the summed per-proof fee, rounded up. */
const feeOfPpkSum = (ppkSum: number): number => Math.ceil(ppkSum / 1000);

/**
 * Upper bound on the cashu input fee a swap over `proofCount` proofs pays
 * (NUT-02: `ceil(ppk * inputs / 1000)`). Sizing an amount down by it keeps the
 * swap that follows from coming up short.
 */
export const inputFeeAllowance = (
  wallet: LoadedWallet,
  proofCount: number,
): number => {
  const ppk = boundKeysetInputFeePpk(wallet);
  return ppk === null || ppk <= 0 ? 0 : feeOfPpkSum(ppk * proofCount);
};

const keysetPpkOf = (wallet: LoadedWallet): ((id: string) => number) => {
  const ppkByKeyset = new Map(
    wallet.keyChain.getKeysets().map((keyset) => [keyset.id, keyset.fee]),
  );
  return (id) => ppkByKeyset.get(id) ?? 0;
};

/**
 * The cashu input fee a swap over exactly these proofs pays, from the fee each
 * proof's keyset publishes. A keyset the wallet does not know counts as free:
 * the mint states its fee when it answers.
 */
export const inputFeeForProofs = (
  wallet: LoadedWallet,
  proofs: ReadonlyArray<{ readonly id: string }>,
): number => {
  const ppkOf = keysetPpkOf(wallet);
  return feeOfPpkSum(proofs.reduce((sum, proof) => sum + ppkOf(proof.id), 0));
};

type PricedProof = { readonly id: string; readonly amount: number };

/** What a proof adds to a fee-inclusive selection: its amount less its own fee. */
const netWorthOf = (wallet: LoadedWallet) => {
  const ppkOf = keysetPpkOf(wallet);
  return (proof: PricedProof): number => proof.amount - ppkOf(proof.id) / 1000;
};

/**
 * The proofs a fee-inclusive swap can spend: cashu-ts's selection
 * (`selectProofsRGLI` with `includeFees`) never picks one worth no more than
 * its own fee.
 */
export const proofsWorthSpending = <P extends PricedProof>(
  wallet: LoadedWallet,
  proofs: ReadonlyArray<P>,
): ReadonlyArray<P> => {
  const netWorth = netWorthOf(wallet);
  return proofs.filter((proof) => netWorth(proof) > 0);
};

/**
 * Every proof a fee-inclusive swap covering `target` can pick: cashu-ts's
 * selection considers only those worth spending, up to the smallest net
 * worth that covers `target` alone. Whatever it picks is among them, so
 * their fee bounds the swap's input fee.
 */
const selectableForTarget = <P extends PricedProof>(
  wallet: LoadedWallet,
  proofs: ReadonlyArray<P>,
  target: number,
): ReadonlyArray<P> => {
  const netWorth = netWorthOf(wallet);
  const worthy = proofsWorthSpending(wallet, proofs);
  const cutoff = Math.min(
    ...worthy.map(netWorth).filter((worth) => worth >= target),
  );
  return worthy.filter((proof) => netWorth(proof) <= cutoff);
};

/**
 * The most input fee a fee-inclusive swap covering `target` out of `proofs`
 * pays: that of every proof its selection can pick.
 */
export const selectionInputFee = (
  wallet: LoadedWallet,
  proofs: ReadonlyArray<PricedProof>,
  target: number,
): number =>
  inputFeeForProofs(wallet, selectableForTarget(wallet, proofs, target));

/**
 * Proof count of the split a swap produces for `amount` from the bound
 * keyset's published denominations, made by the same function cashu-ts uses.
 * Null when the keyset cannot split it (no keys loaded, or no denomination
 * fits), which the swap itself fails on.
 */
const swapProofCount = (
  wallet: LoadedWallet,
  amount: number,
): number | null => {
  const keyset = boundKeyset(wallet);
  if (keyset === undefined || !keyset.hasKeys) return null;
  try {
    return splitAmount(amount, keyset.keys).length;
  } catch {
    return null;
  }
};

/**
 * What a fee-inclusive swap mints for `amount` (cashu-ts `includeFees`): the
 * amount plus the input fee of spending its outputs, raised until the outputs
 * that carry the fee also cover their own. `amount` when the split is
 * unknown, leaving the mint to answer.
 */
export const feeInclusiveTotal = (
  wallet: LoadedWallet,
  amount: number,
): number => {
  const outputs = swapProofCount(wallet, amount);
  if (outputs === null) return amount;
  let fee = inputFeeAllowance(wallet, outputs);
  while (
    inputFeeAllowance(
      wallet,
      outputs + (fee === 0 ? 0 : (swapProofCount(wallet, fee) ?? 0)),
    ) > fee
  ) {
    fee += 1;
  }
  return amount + fee;
};

/**
 * The input fee whoever redeems a token of `amount` pays: the fee of the
 * split a send swap produces on the bound keyset. Zero when that split is
 * unknown, leaving the mint to answer.
 */
export const inputFeeForAmount = (
  wallet: LoadedWallet,
  amount: number,
): number => {
  const proofCount = swapProofCount(wallet, amount);
  return proofCount === null ? 0 : inputFeeAllowance(wallet, proofCount);
};
