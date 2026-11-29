import { useAtomValue } from "@linky-fit/linkstr-react";
import { walletCommandsAtom } from "@linky-fit/linky-core/state/wallet/walletCommands";

/** The wallet owner's commands as they are when called; null until `WalletSync` mounts. */
export const useWalletCommands = () => {
  const commands = useAtomValue(walletCommandsAtom);
  return commands && commands.read;
};
