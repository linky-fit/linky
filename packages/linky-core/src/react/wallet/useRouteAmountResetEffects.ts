import type { ContactId } from "@linky-fit/linksync";
import { useEffect } from "react";
import { useSetNavIntent } from "../helpers";
import { useLatest } from "../useLatest";

export const useRouteAmountResetEffects = (p: {
  routeKind: string;
  setContactPaymentIntent: (i: "pay" | "request") => void;
  setLnAddressPayAmount: (a: string) => void;
  setLnAddressPayNote: (n: string) => void;
  setLnAddressPayContactId: (id: ContactId | null) => void;
  setPayAmount: (a: string) => void;
}): void => {
  const setBack = useSetNavIntent("contactPayBackToChat");
  const ref = useLatest(p);
  useEffect(() => {
    const s = ref.current;
    if (p.routeKind !== "contactPay") {
      setBack(null);
      s.setContactPaymentIntent("pay");
      s.setPayAmount("");
    }
    if (p.routeKind !== "lnAddressPay") {
      s.setLnAddressPayAmount("");
      s.setLnAddressPayNote("");
      s.setLnAddressPayContactId(null);
    }
  }, [p.routeKind, ref, setBack]);
};
