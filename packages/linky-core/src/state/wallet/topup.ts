import type { TopupQuote } from "@linky-fit/linkshu";
import type { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { keep } from "../platform";
export const topupAmountAtom = keep("");
export const topupNoteAtom = keep("");
export const activeTopupAtom = keep<{
  readonly amountSat: number;
  readonly mint: string;
  readonly note: string | null;
  readonly quote: TopupQuote;
  readonly requestId: PaymentRequestId;
} | null>(null);
export const topupInvoiceErrorAtom = keep<string | null>(null);
export const topupInvoiceBusyAtom = keep(false);
export const topupInvoiceQrPayloadAtom = keep<string | null>(null);
export const topupInvoiceCashuRequestAtom = keep<string | null>(null);
