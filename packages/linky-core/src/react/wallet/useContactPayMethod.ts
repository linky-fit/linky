import { useEffect } from "react";
import { useLatest } from "../useLatest";

export const useContactPayMethod = (p: {
  payWithCashuEnabled: boolean;
  routeKind: string;
  selectedContactLnAddress: string;
  selectedContactNpub: string;
  setContactPayMethod: (m: null | "cashu" | "lightning") => void;
}) => {
  const set = useLatest(p.setContactPayMethod);
  const m =
    p.routeKind !== "contactPay"
      ? null
      : p.payWithCashuEnabled && p.selectedContactNpub.trim()
        ? "cashu"
        : "lightning";
  useEffect(() => set.current(m), [m, set]);
};
