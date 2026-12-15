import type { MintUrl } from "@linky-fit/linkshu";
import { paymentBalances } from "@linky-fit/linky-core/lib/testMintGate";
import {
  useWalletBalanceOf,
  useWalletInventory,
} from "@linky-fit/linky-core/react/wallet/useWalletInventory";

/** What the pay screens may spend, null until the inventory was read once. */
export const useLoadedBalance = (sourceMint?: MintUrl) => {
  const inventory = useWalletInventory();
  const balance = useWalletBalanceOf({
    ...inventory,
    balances: paymentBalances(inventory.balances, sourceMint),
  });
  return inventory.loaded ? balance : null;
};
