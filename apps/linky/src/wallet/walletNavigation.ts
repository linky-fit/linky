import { isFeatureEnabled } from "@linky-fit/linky-core/platform/features";
import { useAtomSet } from "@linky-fit/linkstr-react";
import type { SaveCashuDestination } from "@linky-fit/linky-core/react/wallet/useSaveCashuFromText";
import type { ScanDestination } from "@linky-fit/linky-core/react/wallet/useScannedTextHandler";
import {
  bankPaymentEditsAtom,
  bankPaymentPayloadAtom,
} from "@linky-fit/linky-core/state/wallet/bankPayment";
import {
  lnAddressPayAtom,
  lnAddressPayTargetAtom,
  lnInvoicePayTargetAtom,
  type LnAddressPayDraft,
} from "@linky-fit/linky-core/state/wallet/contactPay";
import { onchainSendPrefillAtom } from "@linky-fit/linky-core/state/wallet/onchainTransfers";
import { recurringPaymentPrefillAtom } from "@linky-fit/linky-core/state/wallet/recurring";
import { useMemo } from "react";
import { useNavigate } from "../navigation/navigate";

const EMPTY_LN_ADDRESS_PAY_DRAFT: LnAddressPayDraft = {
  amount: "",
  sendsAll: false,
  note: "",
  contactId: null,
};

/** Where the wallet's flows lead; a payment detail goes into its screen's atom before the screen opens. */
export const useWalletNavigation = () => {
  const { openTab, push, replace } = useNavigate();
  const setLnAddressTarget = useAtomSet(lnAddressPayTargetAtom);
  const setLnAddressPayDraft = useAtomSet(lnAddressPayAtom);
  const setLnInvoiceTarget = useAtomSet(lnInvoicePayTargetAtom);
  const setBankPaymentPayload = useAtomSet(bankPaymentPayloadAtom);
  const setBankPaymentEdits = useAtomSet(bankPaymentEditsAtom);
  const setOnchainSendPrefill = useAtomSet(onchainSendPrefillAtom);
  const setRecurringPaymentPrefill = useAtomSet(recurringPaymentPrefillAtom);
  return useMemo(() => {
    const leaveToWallet = () => openTab("wallet");
    return {
      leaveToWallet,
      afterTokenSaved: (destination: SaveCashuDestination) => {
        if (destination === "wallet") leaveToWallet();
        else replace({ kind: "cashuTokens" });
      },
      openScanned: (destination: ScanDestination) => {
        switch (destination.route) {
          case "lnAddressPay":
            setLnAddressPayDraft(EMPTY_LN_ADDRESS_PAY_DRAFT);
            setLnAddressTarget(destination.lnAddress);
            push({ kind: "lnAddressPay" });
            return;
          case "lnInvoicePay":
            setLnInvoiceTarget(destination.invoice);
            push({ kind: "lnInvoicePay" });
            return;
          case "contact":
            push({ kind: "contact", id: destination.id });
            return;
          case "profile":
            openTab("profile");
            return;
          case "bankPayment":
            if (!isFeatureEnabled("proxyPayments")) return;
            setBankPaymentEdits(null);
            setBankPaymentPayload(destination.spdPayload);
            push({ kind: "bankPayment" });
            return;
          case "onchainSend":
            setOnchainSendPrefill({
              payoutAddress: destination.payoutAddress,
              amount: destination.amount ?? null,
            });
            push({ kind: "onchainSend" });
            return;
          case "recurringPaymentNew":
            setRecurringPaymentPrefill({
              contactId: destination.contactId,
              amountSat: destination.amountSat,
            });
            push({ kind: "recurringPaymentNew" });
            return;
        }
      },
    };
  }, [
    openTab,
    push,
    replace,
    setBankPaymentEdits,
    setBankPaymentPayload,
    setLnAddressPayDraft,
    setLnAddressTarget,
    setLnInvoiceTarget,
    setOnchainSendPrefill,
    setRecurringPaymentPrefill,
  ]);
};
