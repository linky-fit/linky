import { isInvoiceExpired } from "@linky-fit/linky-core/lib/invoiceExpiry";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { useEffect, useState } from "react";

/** An invoice's seconds left, 0 once they ran out and null when it names no expiry, and whether it is too late to pay it. */
export const useInvoiceExpiry = (expiresAtSec: number | null) => {
  const [nowSec, setNowSec] = useState(nowSeconds);
  useEffect(() => {
    if (expiresAtSec === null) return;
    const timer = setInterval(() => setNowSec(nowSeconds()), 1000);
    return () => clearInterval(timer);
  }, [expiresAtSec]);
  return {
    remainingSec:
      expiresAtSec === null ? null : Math.max(0, expiresAtSec - nowSec),
    expired: isInvoiceExpired(expiresAtSec, nowSec),
  };
};
