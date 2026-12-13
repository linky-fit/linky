import type { StoredOperation, StoredProof } from "@linky-fit/linkshu";
import { normalizeMintUrl } from "../utils/mint";
interface MintHolding {
  readonly balance: number;
  readonly pending: number;
}
const EMPTY: MintHolding = { balance: 0, pending: 0 };
export const mintHoldings = (
  proofs: ReadonlyArray<StoredProof>,
  deferredReceives: ReadonlyArray<StoredOperation> = [],
): ReadonlyMap<string, MintHolding> => {
  const map = new Map<string, MintHolding>();
  const add = (mint: string, balance: number, pending: number) => {
    const k = normalizeMintUrl(mint);
    const cur = map.get(k) ?? EMPTY;
    map.set(k, {
      balance: cur.balance + balance,
      pending: cur.pending + pending,
    });
  };
  for (const p of proofs) if (p.state === "available") add(p.mint, p.amount, 0);
  for (const d of deferredReceives) add(d.mint, 0, d.amount);
  return map;
};
export const holdingOf = (
  holdings: ReadonlyMap<string, MintHolding>,
  mint: string,
): MintHolding => holdings.get(normalizeMintUrl(mint)) ?? EMPTY;
