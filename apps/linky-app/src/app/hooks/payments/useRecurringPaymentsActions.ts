import {
  useRecurringMintUrl as useCoreRecurringMintUrl,
  useRecurringPaymentsActions as useCoreRecurringPaymentsActions,
} from "@linky-fit/linky-core/react/wallet/useRecurringPaymentsActions";
import { MAIN_MINT_URL } from "../../../utils/mint";

export type {
  RecurringPaymentInput,
  RecurringPaymentsActions,
} from "@linky-fit/linky-core/react/wallet/useRecurringPaymentsActions";

/** The mint a new recurring payment is bound to, the build's mint standing in for an unchosen default. */
export const useRecurringMintUrl = () => useCoreRecurringMintUrl(MAIN_MINT_URL);

/** `useRecurringPaymentsActions` with the build's mint. */
export const useRecurringPaymentsActions = () =>
  useCoreRecurringPaymentsActions(MAIN_MINT_URL);
