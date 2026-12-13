import { useAtomValue } from "@linky-fit/linkstr-react";
import type { CashuPaymentRequestMessageInfo as Req } from "../../lib/paymentRequestMessage";
import * as Conf from "../../state/shell/confirmations";
import type * as P from "../../state/wallet/payments";
import { useRegistry } from "../helpers";

type Q = P.PaymentRequestQuote;
type QOut = P.QuotePaymentRequestOutcome;
type Pending = Conf.PendingCashuPaymentRequest;
export type ReviewedCashuPaymentRequest = Pending & { readonly quote: Q };
export type UnpayableQuote = Exclude<QOut, Q>;
export type PaymentRequestApproval = "tap" | "scan";
export const needsPaymentRequestConfirmation = (a: {
  readonly autoPayLimit: number;
  readonly approval: PaymentRequestApproval;
  readonly quote: Q | null;
  readonly recipientDiffers: boolean;
}) =>
  !a.quote ||
  a.recipientDiffers ||
  (a.quote._tag === "Lightning" && a.quote.addsMint) ||
  (a.approval === "scan" && a.quote.amount + a.quote.fee > a.autoPayLimit);
const isQ = (o: QOut): o is Q => o._tag === "Direct" || o._tag === "Lightning";
const penA = Conf.pendingCashuPaymentRequestAtom;
type Draft = Omit<Pending, "quote" | "insufficientAmount"> & {
  readonly approval: PaymentRequestApproval;
};
export const useCashuPaymentRequestConfirmation = (s: {
  autoPayLimit: number;
  cashuIsBusy: boolean;
  pay: (reviewed: ReviewedCashuPaymentRequest) => Promise<void>;
  quote: (request: Req, amountSat: number) => Promise<QOut | null>;
  reportUnpayable: (outcome: UnpayableQuote) => void;
}) => {
  const reg = useRegistry();
  const pending = useAtomValue(penA);
  const set = (v: Pending | null) => reg.set(penA, v);
  return {
    pendingCashuPaymentRequestConfirmation: pending,
    reviewCashuPaymentRequest: async ({ approval, ...base }: Draft) => {
      if (s.cashuIsBusy) return;
      const amt = base.request.amount;
      if (amt === null)
        return set({ ...base, quote: null, insufficientAmount: null });
      const out = await s.quote(base.request, amt);
      if (!out) return;
      if (!isQ(out)) return s.reportUnpayable(out);
      const rev = { ...base, quote: out, insufficientAmount: null };
      const { autoPayLimit } = s;
      const { recipientDiffers } = base;
      const a = { autoPayLimit, approval, quote: out, recipientDiffers };
      return needsPaymentRequestConfirmation(a) ? set(rev) : s.pay(rev);
    },
    enterCashuPaymentRequestAmount: async (amt: number) => {
      const cur = reg.get(penA);
      if (!cur || cur.quote !== null || s.cashuIsBusy) return;
      const out = await s.quote(cur.request, amt);
      if (!out) return;
      if (isQ(out))
        return set({ ...cur, quote: out, insufficientAmount: null });
      if (out._tag === "Insufficient")
        return set({ ...cur, insufficientAmount: amt });
      return (set(null), s.reportUnpayable(out));
    },
    closeCashuPaymentRequestConfirmation: () =>
      void (!s.cashuIsBusy && set(null)),
    confirmCashuPaymentRequest: async () => {
      const cur = reg.get(penA);
      if (!cur || cur.quote === null || s.cashuIsBusy) return;
      return (set(null), s.pay({ ...cur, quote: cur.quote }));
    },
  };
};
