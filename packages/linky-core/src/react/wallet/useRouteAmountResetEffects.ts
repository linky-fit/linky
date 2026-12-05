import React from "react";
import type { ContactId } from "@linky-fit/linksync";
import { useSetNavIntent } from "../navIntents";

export interface UseRouteAmountResetEffectsParams {
  routeKind: string;
  setContactPaymentIntent: (intent: "pay" | "request") => void;
  setLnAddressPayAmount: (amount: string) => void;
  setLnAddressPayNote: (note: string) => void;
  setLnAddressPayContactId: (contactId: ContactId | null) => void;
  setPayAmount: (amount: string) => void;
}

export const useRouteAmountResetEffects = ({
  routeKind,
  setContactPaymentIntent,
  setLnAddressPayAmount,
  setLnAddressPayNote,
  setLnAddressPayContactId,
  setPayAmount,
}: UseRouteAmountResetEffectsParams): void => {
  const setContactPayBackToChat = useSetNavIntent("contactPayBackToChat");
  React.useEffect(() => {
    // Reset pay amount when leaving the pay page.
    if (routeKind !== "contactPay") {
      setContactPayBackToChat(null);
      setContactPaymentIntent("pay");
      setPayAmount("");
    }
  }, [
    routeKind,
    setContactPayBackToChat,
    setContactPaymentIntent,
    setPayAmount,
  ]);

  React.useEffect(() => {
    if (routeKind !== "lnAddressPay") {
      setLnAddressPayAmount("");
      setLnAddressPayNote("");
      setLnAddressPayContactId(null);
    }
  }, [
    routeKind,
    setLnAddressPayAmount,
    setLnAddressPayContactId,
    setLnAddressPayNote,
  ]);
};
