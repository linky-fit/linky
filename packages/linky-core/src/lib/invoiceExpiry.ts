import { nowSeconds } from "../utils/time";

/** A device clock this far ahead still pays an invoice the mint would accept. */
const CLOCK_MARGIN_SEC = 60;

/** Whether an invoice is past its expiry, with a margin for a device clock that runs ahead. */
export const isInvoiceExpired = (
  expiresAtSec: number | null,
  nowSec: number = nowSeconds(),
): boolean =>
  expiresAtSec !== null && nowSec >= expiresAtSec + CLOCK_MARGIN_SEC;
