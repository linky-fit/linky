import type { MintUrl } from "@linky-fit/linkshu";
import type { BankOfferId } from "@linky-fit/linkstr";
import type { ContactId } from "@linky-fit/linksync";
import type { BankPaymentOffer } from "@linky-fit/proxy-payment";
import React from "react";
import type { Translate } from "../../i18n/index";
import type { DisplayAmountParts } from "../../utils/displayAmounts";
import {
  paidOverlayContact,
  type PaidOverlayDetails,
} from "../../lib/paidOverlay";
import type { ConfirmedMintMove } from "./useMoveMintFunds";
import type { ContactPayment } from "../../state/wallet/payments";
import type { ContactRowLike, LocalNostrMessage } from "../../types/appTypes";
import type { useContacts } from "../contacts/useDisplayContacts";
import {
  paymentCopy,
  usePaymentsCommands,
  useRememberLinkySupport,
  type Shortfall,
} from "./paymentUi";

/** Resolves true once the token is made and its message stored. */
type PayContactWithCashuMessage = (args: ContactPayment) => Promise<boolean>;

/** "stored" when the message holding the token is stored but the outbox did not take it. */
type TokenMessageSent = "enqueued" | "stored" | null;

export interface UseContactPaymentsParams {
  cashuBalance: number;
  contactPayMethod: "cashu" | "lightning" | null;
  contacts: readonly ContactRowLike[];
  dismissPaymentSending: () => void;
  formatDisplayedAmountParts: (amountSat: number) => DisplayAmountParts;
  getBankPaymentOfferForSettlement: (
    message: LocalNostrMessage,
  ) => BankPaymentOffer | null;
  isBankPaymentOfferCanceled: (offerId: BankOfferId) => boolean;
  offerPeerMove: (move: ConfirmedMintMove) => void;
  payAmount: string;
  pushToast: (message: string) => void;
  rememberFirstPayment: () => void;
  reportShortfall: (shortfall: Shortfall) => void;
  respondToBankPaymentOfferWithGroupState: (
    message: LocalNostrMessage,
    nextStatus: "settled",
  ) => Promise<boolean>;
  /** Settles an offer only once the outbox took the payer's token; otherwise the offer stays open. */
  settleOnlyEnqueuedTokens?: boolean;
  routeKind: string;
  selectedContact: ReturnType<typeof useContacts>[number] | null;
  /** The conversation a token payment went to. */
  openChat: (contactId: ContactId) => void;
  /** The lightning address payment, its draft set first. */
  openLnAddressPay: (lnAddress: string) => void;
  setLnAddressPay: (pay: {
    readonly sourceMint?: MintUrl | undefined;
    amount: string;
    note: string;
    contactId: ContactId;
  }) => void;
  setStatus: React.Dispatch<React.SetStateAction<string | null>>;
  showPaidOverlay: (title?: string, details?: PaidOverlayDetails) => void;
  showPaymentSending: (details: PaidOverlayDetails) => void;
  t: Translate;
  walletOpRunning: boolean;
}

/**
 * Contact payments over messages (linkshu Send, the token as a chat
 * message) mapped to statuses, overlays and navigation.
 */
export const useContactPayments = ({
  cashuBalance,
  contactPayMethod,
  contacts,
  dismissPaymentSending,
  formatDisplayedAmountParts,
  getBankPaymentOfferForSettlement,
  isBankPaymentOfferCanceled,
  payAmount,
  offerPeerMove,
  pushToast,
  rememberFirstPayment,
  reportShortfall,
  respondToBankPaymentOfferWithGroupState,
  routeKind,
  selectedContact,
  openChat,
  openLnAddressPay,
  setLnAddressPay,
  setStatus,
  settleOnlyEnqueuedTokens = false,
  showPaidOverlay,
  showPaymentSending,
  t,
  walletOpRunning,
}: UseContactPaymentsParams) => {
  const commands = usePaymentsCommands();
  const rememberLinkySupport = useRememberLinkySupport();

  const sendTokenMessage = React.useCallback(
    async (args: ContactPayment): Promise<TokenMessageSent> => {
      if (commands === null) {
        setStatus(`${t("errorPrefix")}: Cashu storage is not ready`);
        return null;
      }
      const { amountSat, contact } = args;
      const displayName =
        (contact.name ?? "").trim() ||
        (contact.lnAddress ?? "").trim() ||
        t("appTitle");
      const overlayContact = paidOverlayContact(contact);
      // On screen before the wallet is even asked, so the user sees the payment start at once.
      showPaymentSending({
        direction: "out",
        amountSat,
        contact: overlayContact,
      });
      const outcome = await commands.payContact(args);
      dismissPaymentSending();
      switch (outcome._tag) {
        case "Sent":
          for (const error of outcome.publishErrors)
            pushToast(`${t("payFailed")}: ${error}`);
          if (outcome.publishErrors.length) {
            openChat(outcome.contactId);
            return "stored";
          }
          showPaidOverlay(
            paymentCopy(
              outcome.queued ? t("paidQueuedTo") : t("paidSentTo"),
              formatDisplayedAmountParts(outcome.receipt.amount),
              displayName,
            ),
            {
              direction: "out",
              amountSat: outcome.receipt.amount,
              contact: overlayContact,
            },
          );
          rememberFirstPayment();
          rememberLinkySupport(contact);
          openChat(outcome.contactId);
          return "enqueued";
        case "PeerMintMove":
          offerPeerMove(outcome.move);
          return null;
        case "MissingInbox":
          setStatus(t("noDmInbox"));
          return null;
        case "NoSharedMint":
          setStatus(t("noSharedMint"));
          return null;
        case "AuthorizationChanged":
          setStatus(t("payApprovalChanged"));
          return null;
        case "MissingIdentity":
          setStatus(t("profileMissingNpub"));
          return null;
        case "MissingContactNpub":
          setStatus(t("chatMissingContactNpub"));
          return null;
        case "InvalidContact":
          setStatus(t("payFailed"));
          return null;
        case "Insufficient":
          setStatus(t("payInsufficient"));
          return null;
        case "NetworkError":
          setStatus(t("payNetworkError"));
          return null;
        case "Failed":
          setStatus(
            outcome.insufficient
              ? t("payInsufficient")
              : `${t("payFailed")}: ${outcome.detail}`,
          );
          return null;
        case "Busy":
          return null;
      }
    },
    [
      commands,
      dismissPaymentSending,
      formatDisplayedAmountParts,
      openChat,
      offerPeerMove,
      pushToast,
      rememberFirstPayment,
      rememberLinkySupport,
      setStatus,
      showPaidOverlay,
      showPaymentSending,
      t,
    ],
  );

  const payContactWithCashuMessage =
    React.useCallback<PayContactWithCashuMessage>(
      async (args) => (await sendTokenMessage(args)) !== null,
      [sendTokenMessage],
    );

  /** False when no single mint covers it; the shortfall is reported then. */
  const ensureFunds = React.useCallback(
    async (amountSat: number): Promise<boolean> => {
      if (commands === null) return true;
      const funds = await commands.fundsFor(amountSat);
      if (funds._tag === "Covered") return true;
      reportShortfall(funds);
      return false;
    },
    [commands, reportShortfall],
  );

  const paySelectedContact = React.useCallback(
    async (options?: {
      note?: string | null;
      readonly sourceMint?: MintUrl | undefined;
    }) => {
      if (walletOpRunning) return;
      if (routeKind !== "contactPay") return;
      if (!selectedContact) return;

      const note = (options?.note ?? "").trim() || null;
      const amountSat = Number.parseInt(payAmount.trim(), 10);
      if (!Number.isFinite(amountSat) || amountSat <= 0) {
        setStatus(t("payInvalidAmount"));
        return;
      }
      const sourceMint = options?.sourceMint;
      if (amountSat > cashuBalance && sourceMint) {
        setStatus(t("payInsufficient"));
        return;
      }
      if (amountSat > cashuBalance && !(await ensureFunds(amountSat))) return;

      if (contactPayMethod === "lightning") {
        const lnAddress = (selectedContact.lnAddress ?? "").trim();
        const contactId = selectedContact.id;
        if (!lnAddress || !contactId) {
          setStatus(t("payMissingLn"));
          return;
        }
        setLnAddressPay({
          sourceMint,
          amount: String(amountSat),
          note: note ?? "",
          contactId,
        });
        openLnAddressPay(lnAddress);
        return;
      }

      await payContactWithCashuMessage({
        sourceMint,
        contact: selectedContact,
        amountSat,
        memo: note,
      });
    },
    [
      cashuBalance,
      contactPayMethod,
      ensureFunds,
      openLnAddressPay,
      payAmount,
      payContactWithCashuMessage,
      routeKind,
      selectedContact,
      setLnAddressPay,
      setStatus,
      t,
      walletOpRunning,
    ],
  );

  const settleBankPaymentOffer = React.useCallback(
    async (message: LocalNostrMessage, sourceMint?: MintUrl) => {
      if (walletOpRunning) return;
      const offer = getBankPaymentOfferForSettlement(message);
      if (!offer) {
        setStatus(t("spdPaymentOfferFailed"));
        return;
      }
      if (isBankPaymentOfferCanceled(offer.offerId)) {
        setStatus(t("bankPaymentOfferStatusCanceled"));
        return;
      }
      if (!offer.amountSat) {
        setStatus(t("payInvalidAmount"));
        return;
      }
      const contactId = message.contactId.trim();
      const contact =
        contacts.find(
          (candidate) => (candidate.id ?? "").trim() === contactId,
        ) ?? null;
      if (!contact) {
        setStatus(t("contactNotFound"));
        return;
      }

      const sent = await sendTokenMessage({
        sourceMint,
        contact,
        amountSat: offer.amountSat,
        logCompletedOnly: true,
        paymentNoticeContext: "bank_payment_offer",
        paymentNoticeOfferId: offer.offerId,
      });
      if (sent === null) return;
      if (sent === "stored" && settleOnlyEnqueuedTokens) {
        setStatus(t("bankPaymentOfferSettleNotSent"));
        return;
      }
      await respondToBankPaymentOfferWithGroupState(message, "settled");
    },
    [
      contacts,
      getBankPaymentOfferForSettlement,
      isBankPaymentOfferCanceled,
      respondToBankPaymentOfferWithGroupState,
      sendTokenMessage,
      setStatus,
      settleOnlyEnqueuedTokens,
      t,
      walletOpRunning,
    ],
  );

  return {
    payContactWithCashuMessage,
    paySelectedContact,
    settleBankPaymentOffer,
  };
};
