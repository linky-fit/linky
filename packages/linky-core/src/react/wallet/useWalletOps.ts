import { useAtomValue } from "@linky-fit/linkstr-react";
import { walletOpRunningAtom, walletOpsAtom } from "../../state/wallet/opQueue";

export const useWalletOps = () => {
  const ops = useAtomValue(walletOpsAtom);
  return {
    runExclusive: ops.runExclusiveTask,
    runQueued: ops.runQueuedTask,
    walletOpRunning: useAtomValue(walletOpRunningAtom),
  };
};
