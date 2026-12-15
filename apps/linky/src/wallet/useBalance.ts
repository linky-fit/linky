import {
  useWalletBalance,
  useWalletInventory,
} from "@linky-fit/linky-core/react/wallet/useWalletInventory";

/** What the pay screens may spend, null until the inventory was read once. */
export const useLoadedBalance = () => {
  const balance = useWalletBalance();
  return useWalletInventory().loaded ? balance : null;
};
