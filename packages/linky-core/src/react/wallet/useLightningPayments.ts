import type { LightningInvoicePayment } from "../../state/wallet/walletCommands";
import {
  getLightningInvoicePreview,
  getLnurlPayDisplayText,
  type LnurlPayPreview,
  type MintUrl,
} from "@linky-fit/linkshu";
import { useAtom } from "@linky-fit/linkstr-react";
import React from "react";
import type { Translate } from "../../i18n/index";
import { walletError } from "../../lib/walletError";
import type {
  LightningInvoiceQuote,
  PayInvoiceOptions,
  PayInvoiceOutcome,
  QuoteLightningInvoiceOutcome,
} from "../../state/wallet/payments";
import type { DisplayAmountParts } from "../../utils/displayAmounts";
import { isInvoiceExpired } from "../../lib/invoiceExpiry";
import {
  paidOverlayContact,
  type PaidOverlayDetails,
} from "../../lib/paidOverlay";
import {
  lightningInvoiceQuoteAtom,
  type LightningInvoiceQuoteState,
  pendingLightningInvoiceAtom,
  postPaySaveContactAtom,
} from "../../state/shell/confirmations";
import { useKnownLnAddressPayContact } from "./usePaymentDrafts";
import { useWalletWhole } from "./useWalletInventory";
import {
  paymentCopy,
  usePaymentsCommands,
  useRefuseWhileBusy,
  useRememberLinkySupport,
  type Shortfall,
} from "./paymentUi";

/** Whether an ended payment could have sent anything: the refusals come before any melt; a network error may be offline or a melt cut off. */
const INVOICE_PAYMENT = {
  Paid: "paid",
  Pending: "unknown",
  Failed: "unknown",
  NetworkError: "unknown",
  Insufficient: "notSent",
  NeedsMintMove: "notSent",
  Busy: "notSent",
  Invalid: "notSent",
} as const satisfies Record<PayInvoiceOutcome["_tag"], LightningInvoicePayment>;

export interface UseLightningPaymentsParams {
  dismissPaymentSending: (sendingId: number) => void;
  formatDisplayedAmountParts: (amountSat: number) => DisplayAmountParts;
  /** Opens the wallet once a payment from a pay screen went through. */
  leaveToWallet: () => void;
  rememberFirstPayment: () => void;
  reportShortfall: (shortfall: Shortfall) => void;
  routeKind: string;
  setStatus: React.Dispatch<React.SetStateAction<string | null>>;
  showPaidOverlay: (title?: string, details?: PaidOverlayDetails) => void;
  showPaymentSending: (details: PaidOverlayDetails) => number;
  t: Translate;
}

/** The quote the confirm dialog showed for `invoice`, if it showed one. */
const confirmedQuote = (
  state: LightningInvoiceQuoteState | null,
  invoice: string,
  sourceMint?: MintUrl,
): LightningInvoiceQuote | undefined =>
  state?.invoice === invoice &&
  state.sourceMint === sourceMint &&
  state.outcome !== "pending" &&
  state.outcome._tag === "Quoted"
    ? state.outcome
    : undefined;

/**
 * Lightning payments from the cashu balance (linkshu Melt, LNURL for
 * addresses) mapped to overlays, statuses and navigation. A melt the mint
 * has not settled shows as pending; `useMeltRecovery` finishes it.
 */
export const useLightningPayments = ({
  dismissPaymentSending,
  formatDisplayedAmountParts,
  leaveToWallet,
  rememberFirstPayment,
  reportShortfall,
  routeKind,
  setStatus,
  showPaidOverlay,
  showPaymentSending,
  t,
}: UseLightningPaymentsParams) => {
  const commands = usePaymentsCommands();
  const whole = useWalletWhole();
  const refuseWhileBusy = useRefuseWhileBusy(setStatus, t);
  const rememberLinkySupport = useRememberLinkySupport();
  const [
    pendingLightningInvoiceConfirmation,
    setPendingLightningInvoiceConfirmation,
  ] = useAtom(pendingLightningInvoiceAtom);
  const [postPaySaveContact, setPostPaySaveContact] = useAtom(
    postPaySaveContactAtom,
  );
  const [invoiceQuote, setInvoiceQuote] = useAtom(lightningInvoiceQuoteAtom);
  const [quoteRound, requote] = React.useReducer(
    (round: number) => round + 1,
    0,
  );

  const { knownLnAddressPayContact } = useKnownLnAddressPayContact(routeKind);

  // Only retry a provisional shortage. A successful quote binds the mint and fee cap.
  const quotedDuringRestore = React.useRef(false);
  React.useEffect(() => {
    if (!whole) {
      quotedDuringRestore.current =
        pendingLightningInvoiceConfirmation !== null;
    } else if (
      quotedDuringRestore.current &&
      invoiceQuote?.outcome !== "pending"
    ) {
      quotedDuringRestore.current = false;
      if (invoiceQuote?.outcome._tag === "Insufficient") requote();
    }
  }, [invoiceQuote, pendingLightningInvoiceConfirmation, whole]);

  // The fee estimate of the invoice waiting for confirmation; a stale answer is dropped.
  React.useEffect(() => {
    const pending = pendingLightningInvoiceConfirmation;
    if (pending === null || pending.amountSat === null || commands === null) {
      setInvoiceQuote(null);
      return;
    }
    const { invoice, sourceMint } = pending;
    let current = true;
    setInvoiceQuote({ invoice, sourceMint, outcome: "pending" });
    void commands
      .quoteLightningInvoice(invoice, undefined, sourceMint)
      .catch(
        (error: unknown): QuoteLightningInvoiceOutcome => ({
          _tag: "Failed",
          error: walletError(error, "payPricingFailed"),
        }),
      )
      .then((outcome) => {
        if (current) setInvoiceQuote({ invoice, sourceMint, outcome });
      });
    return () => {
      current = false;
    };
  }, [
    commands,
    pendingLightningInvoiceConfirmation,
    quoteRound,
    setInvoiceQuote,
  ]);

  const payInvoice = React.useCallback(
    async (
      invoice: string,
      options?: PayInvoiceOptions,
    ): Promise<PayInvoiceOutcome["_tag"]> => {
      if (commands === null) {
        setStatus(t("walletNotReady"));
        return "Invalid";
      }
      const preview = getLightningInvoicePreview(invoice);
      if (isInvoiceExpired(preview?.expiresAtSec ?? null)) {
        setStatus(t("lightningInvoiceExpired"));
        return "Invalid";
      }
      if (refuseWhileBusy()) return "Busy";
      // On screen before the wallet is even asked, so the user sees the payment start at once.
      const sendingId = showPaymentSending({
        direction: "out",
        amountSat: preview?.amountSat ?? options?.amountSat ?? null,
      });
      const outcome = await commands
        .payLightningInvoice(invoice, options)
        .finally(() => dismissPaymentSending(sendingId));
      switch (outcome._tag) {
        case "Paid": {
          const amount = outcome.receipt.paidAmount;
          showPaidOverlay(
            paymentCopy(t("paidSent"), formatDisplayedAmountParts(amount)),
            { direction: "out", amountSat: amount },
          );
          rememberFirstPayment();
          break;
        }
        case "Pending":
          setStatus(t("payPending"));
          rememberFirstPayment();
          break;
        case "Insufficient":
        case "NeedsMintMove":
          reportShortfall(outcome);
          return outcome._tag;
        case "Failed":
          setStatus(t(outcome.error.key));
          return outcome._tag;
        case "NetworkError":
          setStatus(t("payNetworkError"));
          return outcome._tag;
        case "Busy":
          setStatus(t("walletBusy"));
          return outcome._tag;
        case "Invalid":
          return outcome._tag;
      }
      if (routeKind === "manualPay" || routeKind === "lnInvoicePay")
        leaveToWallet();
      return outcome._tag;
    },
    [
      commands,
      dismissPaymentSending,
      formatDisplayedAmountParts,
      leaveToWallet,
      refuseWhileBusy,
      rememberFirstPayment,
      reportShortfall,
      routeKind,
      setStatus,
      showPaidOverlay,
      showPaymentSending,
      t,
    ],
  );

  /** Pays `invoice`; `amountSat` is what an amountless one is paid with. */
  const payLightningInvoiceWithCashu = React.useCallback(
    async (
      invoice: string,
      amountSat?: number,
    ): Promise<LightningInvoicePayment> =>
      INVOICE_PAYMENT[await payInvoice(invoice, { amountSat })],
    [payInvoice],
  );

  const payLightningAddressWithCashu = React.useCallback(
    async (
      lnAddress: string,
      amountSat: number,
      comment?: string | null,
      preview?: LnurlPayPreview | null,
      sendsAll = false,
    ): Promise<void> => {
      if (commands === null) {
        setStatus(t("walletNotReady"));
        return;
      }
      if (refuseWhileBusy()) return;
      const contact = knownLnAddressPayContact;
      const sendingId = showPaymentSending({
        direction: "out",
        amountSat,
        contact: paidOverlayContact(contact),
      });
      const outcome = await commands
        .payLightningAddress({
          lnAddress,
          amountSat,
          contact,
          comment: comment ?? null,
          preview: preview ?? null,
          sendsAll,
        })
        .finally(() => dismissPaymentSending(sendingId));
      switch (outcome._tag) {
        case "Paid": {
          const { receipt, lightningAddress, successAction } = outcome;
          rememberFirstPayment();
          rememberLinkySupport(contact);
          showPaidOverlay(
            paymentCopy(
              t("paidSentTo"),
              formatDisplayedAmountParts(receipt.paidAmount),
              (contact?.name ?? "").trim() ||
                getLnurlPayDisplayText(lnAddress.trim()),
            ),
            {
              direction: "out",
              amountSat: receipt.paidAmount,
              contact: paidOverlayContact(contact),
            },
          );
          if (successAction?.tag === "message") {
            setStatus(
              t("lnurlSuccessActionMessage").replace(
                "{message}",
                successAction.message,
              ),
            );
          } else if (successAction?.tag === "url") {
            setStatus(
              t("lnurlSuccessActionUrl")
                .replace("{description}", successAction.description ?? "")
                .replace("{url}", successAction.url),
            );
          }
          if (lightningAddress && !contact?.id) {
            setPostPaySaveContact({
              lnAddress: lightningAddress,
              amountSat: receipt.paidAmount,
            });
          }
          break;
        }
        case "Pending":
          setStatus(t("payPending"));
          rememberFirstPayment();
          break;
        case "Insufficient":
        case "NeedsMintMove":
          reportShortfall(outcome);
          return;
        case "InvalidAmount":
          setStatus(`${t("errorPrefix")}: ${t("payInvalidAmount")}`);
          return;
        case "Failed":
          setStatus(t(outcome.error.key));
          return;
        case "NetworkError":
          setStatus(t("payNetworkError"));
          return;
        case "Busy":
          setStatus(t("walletBusy"));
          return;
        case "Invalid":
          return;
      }
      leaveToWallet();
    },
    [
      commands,
      dismissPaymentSending,
      formatDisplayedAmountParts,
      knownLnAddressPayContact,
      leaveToWallet,
      refuseWhileBusy,
      rememberFirstPayment,
      rememberLinkySupport,
      reportShortfall,
      setStatus,
      showPaidOverlay,
      showPaymentSending,
      t,
      setPostPaySaveContact,
    ],
  );

  const closeLightningInvoiceConfirmation = React.useCallback(() => {
    setPendingLightningInvoiceConfirmation(null);
  }, [setPendingLightningInvoiceConfirmation]);

  const confirmLightningInvoicePayment = React.useCallback(async () => {
    const pending = pendingLightningInvoiceConfirmation;
    if (!pending) return;
    // Without a confirmed quote yet, the melt asks the mint for its own.
    const quote = confirmedQuote(
      invoiceQuote,
      pending.invoice,
      pending.sourceMint,
    );
    const ended = await payInvoice(pending.invoice, {
      quote,
      sourceMint: pending.sourceMint,
    });
    if (ended === "Paid" || ended === "Pending")
      setPendingLightningInvoiceConfirmation(null);
    // A failed attempt may have used up, outlived or outdated the estimate; the dialog shows a fresh one.
    else requote();
  }, [
    invoiceQuote,
    payInvoice,
    pendingLightningInvoiceConfirmation,
    setPendingLightningInvoiceConfirmation,
  ]);

  return {
    closeLightningInvoiceConfirmation,
    confirmLightningInvoicePayment,
    payLightningAddressWithCashu,
    payLightningInvoiceWithCashu,
    pendingLightningInvoiceConfirmation,
    postPaySaveContact,
    setPendingLightningInvoiceConfirmation,
    setPostPaySaveContact,
  };
};
