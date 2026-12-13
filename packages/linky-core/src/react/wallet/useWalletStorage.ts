import { useAtomSuspense } from "@linky-fit/linkstr-react";
import { ownerStorageAtom } from "../../state/wallet/ownerStorage";
import { paymentLogAtom } from "../../state/wallet/paymentLog";

export const usePaymentLog = () => useAtomSuspense(paymentLogAtom).value;
export const useOwnerStorage = () => useAtomSuspense(ownerStorageAtom).value;
