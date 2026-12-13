import { useMemo } from "react";
import type { ResumePendingCashuAutoswapClaims } from "../../state/linkshu/commands";
import { useTransactionRecords } from "../useLinksync";
import { useMeltRecovery, type UseMeltRecoveryParams } from "./useMeltRecovery";
import { useResumeOnLaunchAndOnline } from "./useResumeOnLaunchAndOnline";

export const useWalletResumes = ({
  resumePendingCashuAutoswapClaims: claims,
  ...rest
}: Omit<UseMeltRecoveryParams, "records"> & {
  resumePendingCashuAutoswapClaims: ResumePendingCashuAutoswapClaims | null;
}) => {
  const fn = useMemo(
    () =>
      claims &&
      (() =>
        void claims().catch((e: unknown) =>
          console.warn("[linky][autoswap] resumePendingClaims failed", e),
        )),
    [claims],
  );
  useResumeOnLaunchAndOnline(fn, rest.subscribeReconnect);
  useMeltRecovery({ ...rest, records: useTransactionRecords() });
};
