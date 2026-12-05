import React from "react";
import {
  useWalletResumes as useCoreWalletResumes,
  type UseWalletResumesParams,
} from "@linky-fit/linky-core/react/wallet/useWalletResumes";
import type { ReceiveCashuToken } from "@linky-fit/linky-core/state/linkshu/commands";
import { drainLegacyAcceptedCashuToken } from "@linky-fit/linky-core/lib/legacyAcceptedTokenDrain";
import { localStorageKv } from "../../../utils/storage";
import { useDocumentVisible } from "../../../hooks/useDocumentVisible";
import { useOnline } from "@linky-fit/linky/platform/useOnline.web";
import { subscribeOnline } from "../../../hooks/subscribeOnline";

/** `useWalletResumes` on the browser's signals, plus the legacy accepted-token drain. */
export const useWalletResumes = ({
  receiveCashuToken,
  ...params
}: Omit<UseWalletResumesParams, "online" | "subscribeReconnect" | "visible"> & {
  receiveCashuToken: ReceiveCashuToken | null;
}) => {
  // Legacy migration; removal gate in linky-core/src/react/migrations/AGENTS.md
  React.useEffect(() => {
    if (receiveCashuToken === null) return;
    void drainLegacyAcceptedCashuToken(localStorageKv, receiveCashuToken);
  }, [receiveCashuToken]);

  useCoreWalletResumes({
    ...params,
    online: useOnline(),
    subscribeReconnect: subscribeOnline,
    visible: useDocumentVisible(),
  });
};
