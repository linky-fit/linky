import {
  useTopupFlow as useCoreTopupFlow,
  type UseTopupFlowParams,
} from "@linky-fit/linky-core/react/wallet/useTopupFlow";
import { navigateTo } from "../../../hooks/useRouting";
import { subscribeOnline } from "../../../hooks/subscribeOnline";
import { MAIN_MINT_URL } from "../../../utils/mint";

export { useTopupInvoice } from "@linky-fit/linky-core/react/wallet/useTopupFlow";

const leaveInvoice = () => navigateTo({ route: "wallet" });

/** `useTopupFlow` with the hash routes, the build's mint and the browser's `online` event. */
export const useTopupFlow = (
  params: Omit<
    UseTopupFlowParams,
    "leaveInvoice" | "mainMintUrl" | "subscribeReconnect"
  >,
) =>
  useCoreTopupFlow({
    ...params,
    leaveInvoice,
    mainMintUrl: MAIN_MINT_URL,
    subscribeReconnect: subscribeOnline,
  });
