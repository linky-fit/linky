import {
  useLightningPayments as useCoreLightningPayments,
  type UseLightningPaymentsParams,
} from "@linky-fit/linky-core/react/wallet/useLightningPayments";
import { navigateTo } from "../../../hooks/useRouting";

const leaveToWallet = () => navigateTo({ route: "wallet" });

/** `useLightningPayments` returning to the wallet over the hash routes. */
export const useLightningPayments = (
  params: Omit<UseLightningPaymentsParams, "leaveToWallet">,
) => useCoreLightningPayments({ ...params, leaveToWallet });
