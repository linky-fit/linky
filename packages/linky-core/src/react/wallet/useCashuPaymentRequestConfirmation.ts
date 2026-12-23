import type { MintUrl } from "@linky-fit/linkshu";
import { useAtom } from "@linky-fit/linkstr-react";
import { useCallback } from "react";
import type { CashuPaymentRequestMessageInfo } from "../../lib/paymentRequestMessage";
import {
  pendingCashuPaymentRequestAtom,
  type PendingCashuPaymentRequest,
} from "../../state/shell/confirmations";
import type {
  PaymentRequestQuote,
  QuotePaymentRequestOutcome,
} from "../../state/wallet/payments";

export type ReviewedCashuPaymentRequest = PendingCashuPaymentRequest & {
  readonly quote: PaymentRequestQuote;
};

export type UnpayableQuote = Exclude<
  QuotePaymentRequestOutcome,
  PaymentRequestQuote | { readonly _tag: "NetworkError" }
>;

const UNPRICED = {
  quote: null,
  insufficientAmount: null,
  pricingFailed: false,
} as const;

/**
 * How the user started a payment: a tap on a request's Pay is the approval
 * itself unless the request adds its own fee to the amount shown there, a scan is held to the auto-pay limit over everything that leaves
 * the wallet and never approves a move between mints.
 */
export type PaymentRequestApproval = "tap" | "scan";

/** Whether the user reviews a request before it is paid. */
export const needsPaymentRequestConfirmation = ({
  autoPayLimit,
  approval,
  quote,
  recipientDiffers,
}: {
  readonly autoPayLimit: number;
  readonly approval: PaymentRequestApproval;
  readonly quote: PaymentRequestQuote | null;
  readonly recipientDiffers: boolean;
}): boolean =>
  quote === null ||
  recipientDiffers ||
  (quote._tag === "Lightning" && (quote.addsMint || approval === "scan")) ||
  (approval === "tap" && quote._tag === "Direct" && quote.methodFee > 0) ||
  (approval === "scan" && quote.amount + quote.fee > autoPayLimit);

const isQuote = (
  outcome: QuotePaymentRequestOutcome,
): outcome is PaymentRequestQuote =>
  outcome._tag === "Direct" || outcome._tag === "Lightning";

interface UseCashuPaymentRequestConfirmationParams {
  autoPayLimit: number;
  cashuIsBusy: boolean;
  pay: (reviewed: ReviewedCashuPaymentRequest) => Promise<void>;
  /** Null while the wallet is not ready. */
  quote: (
    request: CashuPaymentRequestMessageInfo,
    amountSat: number,
    sourceMint?: MintUrl,
  ) => Promise<QuotePaymentRequestOutcome | null>;
  /** Tells the user why a request cannot be paid as quoted. */
  reportUnpayable: (outcome: UnpayableQuote) => void;
}

/** Prices a payment request, then pays it or holds it for the user to review. */
export const useCashuPaymentRequestConfirmation = ({
  autoPayLimit,
  cashuIsBusy,
  pay,
  quote,
  reportUnpayable,
}: UseCashuPaymentRequestConfirmationParams) => {
  const [pending, setPending] = useAtom(pendingCashuPaymentRequestAtom);

  const reviewCashuPaymentRequest = useCallback(
    async (
      draft: Pick<
        PendingCashuPaymentRequest,
        | "sourceMint"
        | "chat"
        | "isPaymentAuthorized"
        | "onPaid"
        | "recipientDiffers"
        | "recipientName"
        | "request"
        | "summary"
      > & { readonly approval: PaymentRequestApproval },
    ) => {
      const { approval, ...base } = draft;
      const amount = base.request.amount;
      if (amount === null) {
        setPending({ ...base, ...UNPRICED });
        return;
      }
      const outcome = await quote(base.request, amount, base.sourceMint);
      if (outcome === null) return;
      if (outcome._tag === "NetworkError") {
        setPending({ ...base, ...UNPRICED, pricingFailed: true });
        return;
      }
      if (!isQuote(outcome)) {
        reportUnpayable(outcome);
        return;
      }
      const reviewed = { ...base, ...UNPRICED, quote: outcome };
      if (
        needsPaymentRequestConfirmation({
          autoPayLimit,
          approval,
          quote: outcome,
          recipientDiffers: base.recipientDiffers,
        })
      ) {
        setPending(reviewed);
        return;
      }
      await pay(reviewed);
    },
    [autoPayLimit, pay, quote, reportUnpayable, setPending],
  );

  /** Prices the entered amount, or a request's own amount again after a network error. */
  const enterCashuPaymentRequestAmount = useCallback(
    async (amountSat: number) => {
      if (!pending || cashuIsBusy) return;
      const draft = { ...pending, ...UNPRICED };
      setPending(draft);
      const outcome = await quote(
        pending.request,
        amountSat,
        pending.sourceMint,
      );
      if (outcome === null) return;
      if (isQuote(outcome)) {
        setPending((current) =>
          current === draft ? { ...draft, quote: outcome } : current,
        );
        return;
      }
      if (outcome._tag === "NetworkError") {
        setPending((current) =>
          current === draft ? { ...draft, pricingFailed: true } : current,
        );
        return;
      }
      if (outcome._tag === "Insufficient" && pending.request.amount === null) {
        setPending((current) =>
          current === draft
            ? { ...draft, insufficientAmount: amountSat }
            : current,
        );
        return;
      }
      setPending((current) => (current === draft ? null : current));
      reportUnpayable(outcome);
    },
    [cashuIsBusy, pending, quote, reportUnpayable, setPending],
  );

  const closeCashuPaymentRequestConfirmation = useCallback(() => {
    if (cashuIsBusy) return;
    setPending(null);
  }, [cashuIsBusy, setPending]);

  const confirmCashuPaymentRequest = useCallback(async () => {
    if (!pending || pending.quote === null || cashuIsBusy) return;
    const { quote: reviewedQuote } = pending;
    setPending(null);
    await pay({ ...pending, quote: reviewedQuote });
  }, [cashuIsBusy, pay, pending, setPending]);

  return {
    closeCashuPaymentRequestConfirmation,
    confirmCashuPaymentRequest,
    enterCashuPaymentRequestAmount,
    pendingCashuPaymentRequestConfirmation: pending,
    reviewCashuPaymentRequest,
  };
};
