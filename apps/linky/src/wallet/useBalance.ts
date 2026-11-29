import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  useWalletBalance,
  useWalletInventory,
} from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { platformAtom } from "@linky-fit/linky-core/state/platform";

/** What the pay screens may spend, null until the inventory was read once. */
export const useLoadedBalance = () => {
  const { config } = useAtomValue(platformAtom);
  const balance = useWalletBalance(config.mainMintUrl);
  return useWalletInventory().loaded ? balance : null;
};
