import { splitAmount } from "@cashu/cashu-ts";
import { Amount, KeysetId } from "../../domain/primitives";
import { totalAmount } from "../../internal/proofs";
import {
  inputFeeAllowance,
  inputFeeForProofs,
  proofsWorthSpending,
  selectionInputFee,
} from "../../mint/internal/keysetFees";
import type { LoadedWallet } from "../../mint/internal/WalletInstances";
import { decodeTokenText } from "../../token/codec";
import { Proof, type TokenTransfer } from "../../token/domain";
import { encodeProofs } from "../../token/internal/cashuProofs";

/** Price the return and the next send without swapping or deriving any secrets. */
export const replacementAmounts = (
  wallet: LoadedWallet,
  transfer: TokenTransfer,
  available: ReadonlyArray<Proof>,
  maxLength: number,
): number[] => {
  const keysets = wallet.keyChain.getKeysets();
  const active = keysets.find((keyset) => keyset.id === wallet.keysetId);
  const token = decodeTokenText(
    transfer.tokenText,
    keysets.map((keyset) => keyset.id),
  );
  if (
    !active?.hasKeys ||
    !token ||
    token.proofs.some((proof) => !/^[0-9a-f]{64}$/i.test(proof.secret))
  )
    return [];
  const keys = active.keys;
  const id = KeysetId.make(active.id);
  const returned = transfer.amount - inputFeeForProofs(wallet, token.proofs);
  if (returned <= 0) return [];
  const split = (value: number) => {
    try {
      return splitAmount(value, keys).map(
        (part) =>
          new Proof({
            id,
            amount: Amount.make(part.toNumber()),
            secret: "0".repeat(64),
            C: "02" + "00".repeat(32),
          }),
      );
    } catch {
      // A mint need not publish a key for every denomination.
      return [];
    }
  };
  const refund = split(returned);
  if (!refund.length) return [];
  const balance = [...available, ...refund];
  const total = totalAmount(proofsWorthSpending(wallet, balance));
  const fits = (value: number) => {
    if (value <= 0 || value + selectionInputFee(wallet, balance, value) > total)
      return false;
    const proofs = split(value);
    if (!proofs.length || value <= inputFeeAllowance(wallet, proofs.length))
      return false;
    const candidate = encodeProofs({
      mint: transfer.mint,
      unit: transfer.unit,
      memo: token.memo,
      proofs,
    });
    return candidate !== null && candidate.tokenText.length <= maxLength;
  };

  // Rounding at successive denominations drops low proofs. A carry can make a larger amount smaller on the wire.
  const ceiling = Math.min(
    transfer.amount - 1,
    total - inputFeeAllowance(wallet, 1),
  );
  let lower = 0;
  let higher = 0;
  for (const step of Object.keys(keys)
    .map(Number)
    .sort((a, b) => a - b)) {
    const below = Math.floor(ceiling / step) * step;
    const above = (Math.floor(transfer.amount / step) + 1) * step;
    if (!lower && fits(below)) lower = below;
    if (!higher && fits(above)) higher = above;
    if ((lower && higher) || step > total) break;
  }
  return [lower, higher].filter(Boolean);
};
