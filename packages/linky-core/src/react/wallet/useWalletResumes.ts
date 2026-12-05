import type { StoredOperation } from "@linky-fit/linkshu";
import type { TransactionsRepository } from "@linky-fit/linksync";
import React from "react";
import type { Translate } from "../../i18n/index";
import type {
  ResumePendingCashuAutoswapClaims,
  ResumePendingCashuMelts,
} from "../../state/linkshu/commands";
import { useMeltRecovery } from "./useMeltRecovery";
import { useTransactionRecords } from "../useLinksync";
import {
  useResumeOnLaunchAndOnline,
  type SubscribeReconnect,
} from "./useResumeOnLaunchAndOnline";

export interface UseWalletResumesParams {
  /** The device reports a connection. */
  online: boolean;
  operations: ReadonlyArray<StoredOperation>;
  pushToast: (message: string) => void;
  resumePendingCashuAutoswapClaims: ResumePendingCashuAutoswapClaims | null;
  resumePendingCashuMelts: ResumePendingCashuMelts | null;
  /** Fires when the device can reach the network again. */
  subscribeReconnect: SubscribeReconnect;
  t: Translate;
  transactions: Pick<TransactionsRepository, "update">;
  /** The page is visible, or the app in the foreground. */
  visible: boolean;
}

/** Finishes wallet work an earlier session left: mint move claims and unsettled melts. */
export const useWalletResumes = ({
  online,
  operations,
  pushToast,
  resumePendingCashuAutoswapClaims,
  resumePendingCashuMelts,
  subscribeReconnect,
  t,
  transactions,
  visible,
}: UseWalletResumesParams) => {
  useResumeOnLaunchAndOnline(
    React.useMemo(() => {
      if (resumePendingCashuAutoswapClaims === null) return null;
      return () => {
        void resumePendingCashuAutoswapClaims().catch((error: unknown) => {
          console.warn("[linky][autoswap] resumePendingClaims failed", error);
        });
      };
    }, [resumePendingCashuAutoswapClaims]),
    subscribeReconnect,
  );

  const records = useTransactionRecords();
  useMeltRecovery({
    online,
    operations,
    pushToast,
    records,
    resumePendingCashuMelts,
    subscribeReconnect,
    t,
    transactions,
    visible,
  });
};
