import { useAtomSet } from "@linky-fit/linkstr-react";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import type { SaveCashuDestination } from "@linky-fit/linky-core/react/wallet/useSaveCashuFromText";
import type { ScanDestination } from "@linky-fit/linky-core/react/wallet/useScannedTextHandler";
import {
  lnAddressPayTargetAtom,
  lnInvoicePayTargetAtom,
} from "@linky-fit/linky-core/state/wallet/contactPay";
import { useMemo } from "react";
import { openTab, useNavigate, useTabsAtBottom } from "../navigation/navigate";

/** Where the wallet's flows lead; a payment detail goes into its screen's atom before the screen opens. */
export const useWalletNavigation = () => {
  const tabsAtBottom = useTabsAtBottom();
  const { push, replace } = useNavigate();
  const setStatus = useSetStatus();
  const { t } = useTranslation();
  const setLnAddressTarget = useAtomSet(lnAddressPayTargetAtom);
  const setLnInvoiceTarget = useAtomSet(lnInvoicePayTargetAtom);
  return useMemo(() => {
    const leaveToWallet = () => openTab("wallet", tabsAtBottom);
    return {
      leaveToWallet,
      afterTokenSaved: (destination: SaveCashuDestination) => {
        if (destination === "wallet") leaveToWallet();
        else replace({ kind: "cashuTokens" });
      },
      openScanned: (destination: ScanDestination) => {
        switch (destination.route) {
          case "lnAddressPay":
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
            openTab("profile", tabsAtBottom);
            return;
          case "bankPayment":
          case "onchainSend":
            setStatus(t("screenNotBuilt"));
            return;
        }
      },
    };
  }, [
    push,
    replace,
    setLnAddressTarget,
    setLnInvoiceTarget,
    setStatus,
    t,
    tabsAtBottom,
  ]);
};
