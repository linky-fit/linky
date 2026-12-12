import type { RestoreProgress } from "@linky-fit/linkshu";
import type { CashuOperationId } from "@linky-fit/linksync";
import { keep, keepRead } from "../platform";
export const tokenBulkCheckBusyAtom = keep(false);
export const tokenRecoveryAtom = keep<{
  readonly busy: boolean;
  readonly progress: RestoreProgress | null;
}>({ busy: false, progress: null });
export const tokenContactPickAtom = keep<CashuOperationId | null>(null);
export const issueTokenAmountAtom = keep("");
export const receiveTokenDraftAtom = keep("");
const makeGuard = () => {
  let running = false;
  return {
    isRunning: () => running,
    enter: () => {
      running = true;
    },
    leave: () => {
      running = false;
    },
  };
};
export const tokenRunGuardsAtom = keepRead(() => ({
  reclaim: makeGuard(),
  recover: makeGuard(),
}));
