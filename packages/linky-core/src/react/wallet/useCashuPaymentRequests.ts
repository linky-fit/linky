import type { MintUrl } from "@linky-fit/linkshu";
import { RegistryContext, useAtomValue } from "@linky-fit/linkstr-react";
import type { ContactId } from "@linky-fit/linksync";
import { decodeNpub, encodeNpub, parsePubkey } from "@linky-fit/linkstr";
import React from "react";
import { useLatest } from "../useLatest";
import type { Translate } from "../../i18n/index";
import type { DisplayAmountParts } from "../../utils/displayAmounts";
import { formatMintHost, normalizeMintUrl } from "../../utils/mint";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { nowSeconds } from "../../utils/time";
import {
  isCurrentChatPaymentRequest,
  paysOutsideChat,
} from "../../lib/chatPaymentRequestAuthorization";
import {
  paidOverlayContact,
  type PaidOverlayDetails,
} from "../../lib/paidOverlay";
import {
  parseCashuPaymentRequestMessage,
  type CashuPaymentRequestMessageInfo,
} from "../../lib/paymentRequestMessage";
import { earlierPaymentOf } from "../../lib/paymentRequestStatus";
import type { ReplyContext } from "../../state/messages/chat";
import { allowTestMintsAtom } from "../../state/session/settings";
import {
  paymentRequestInFlightAtom,
  type PendingCashuPaymentRequest,
} from "../../state/shell/confirmations";
import { defaultMintAtom } from "../../state/wallet/defaultMint";
import {
  historyLoadedAtom,
  transactionRecordsAtom,
  walletOperationsAtom,
} from "../../state/wallet/history";
import type { OnchainTransferPaymentOptions } from "../../state/wallet/walletCommands";
import {
  planPaymentRequestMint,
  sendFeeAllowance,
} from "../../state/wallet/paymentRequestPlan";
import { getMintFeePpk } from "../../lib/mintInfoHelpers";
import type { ContactRowLike, LocalNostrMessage } from "../../types/appTypes";
import type { SavedNpubContact } from "../../state/contacts/commands";
import { normalizePubkeyHex } from "../../lib/contactIdentity";
import { useRequestMintUrls } from "./useRequestMintUrls";
import { useMintInfoByUrl, useTouchMintInfo } from "./useMintInfo";
import {
  useCashuPaymentRequestConfirmation,
  type PaymentRequestApproval,
  type ReviewedCashuPaymentRequest,
  type UnpayableQuote,
} from "./useCashuPaymentRequestConfirmation";
import { useSetNavIntent } from "../navIntents";
import {
  paymentCopy,
  usePaymentsCommands,
  useRefuseWhileBusy,
  type Shortfall,
} from "./paymentUi";
import { useWalletInventory } from "./useWalletInventory";

interface UseCashuPaymentRequestsParams {
  autoPayLimit: number;
  chatMessages: readonly LocalNostrMessage[];
  contacts: readonly ContactRowLike[];
  currentNpub: string | null;
  dismissPaymentSending: (sendingId: number) => void;
  formatDisplayedAmountParts: (amountSat: number) => DisplayAmountParts;
  latestMessages: () => readonly LocalNostrMessage[];
  nostrMessagesLocal: readonly LocalNostrMessage[];
  nostrMessagesRecent: readonly LocalNostrMessage[];
  /** Where a payment from a request that names a contact ends. */
  openChat: (contactId: ContactId) => void;
  rememberFirstPayment: () => void;
  reportShortfall: (shortfall: Shortfall) => void;
  saveNpubContact: (npub: string) => SavedNpubContact | null;
  selectedChatContact: {
    readonly isUnknownContact?: boolean | undefined;
  } | null;
  selectedContact: ContactRowLike | null;
  setStatus: React.Dispatch<React.SetStateAction<string | null>>;
  showPaidOverlay: (title?: string, details?: PaidOverlayDetails) => void;
  showPaymentSending: (details: PaidOverlayDetails) => number;
  t: Translate;
  walletOpRunning: boolean;
}

const replyContextOf = (message: LocalNostrMessage): ReplyContext | null => {
  const replyToId = (message.rumorId ?? "").trim();
  if (!replyToId) return null;
  return {
    replyToId,
    rootMessageId: (message.rootMessageId ?? "").trim() || replyToId,
    replyToContent: message.content.trim() || null,
  };
};

const hostOf = (url: string | null): string | null => {
  try {
    return url ? new URL(url).hostname || null : null;
  } catch {
    return null;
  }
};

/**
 * NUT-18 cashu payment requests: paying one from a scan or a chat message
 * (the NUT-18 payload over its nostr or POST transport). A request is paid
 * once at a time; another tap on it meanwhile is dropped, and another request
 * is refused with a status.
 */
export const useCashuPaymentRequests = ({
  autoPayLimit,
  chatMessages,
  contacts,
  currentNpub,
  dismissPaymentSending,
  formatDisplayedAmountParts,
  latestMessages,
  nostrMessagesLocal,
  nostrMessagesRecent,
  openChat,
  rememberFirstPayment,
  reportShortfall,
  saveNpubContact,
  selectedChatContact,
  selectedContact,
  setStatus,
  showPaidOverlay,
  showPaymentSending,
  t,
  walletOpRunning,
}: UseCashuPaymentRequestsParams) => {
  const commands = usePaymentsCommands();
  const refuseWhileBusy = useRefuseWhileBusy(setStatus, t);
  const registry = React.useContext(RegistryContext);
  const runForRequest = React.useCallback(
    async (
      request: CashuPaymentRequestMessageInfo,
      task: () => Promise<void>,
    ): Promise<void> => {
      const inFlight = registry.get(paymentRequestInFlightAtom);
      if (inFlight !== null) {
        if (inFlight.encodedRequest !== request.encodedRequest)
          setStatus(t("walletBusy"));
        return;
      }
      registry.set(paymentRequestInFlightAtom, request);
      try {
        await task();
      } finally {
        registry.set(paymentRequestInFlightAtom, null);
      }
    },
    [registry, setStatus, t],
  );
  const contactsRef = useLatest(contacts);
  const openSavedContact = useSetNavIntent("openSavedContactNpub");
  const touchMintInfo = useTouchMintInfo();
  const requestMints = useRequestMintUrls();
  const mintInfoByUrl = useMintInfoByUrl();
  const allowTestMints = useAtomValue(allowTestMintsAtom);
  const defaultMint = useAtomValue(defaultMintAtom);
  const { balances, loaded } = useWalletInventory();

  /** The saved contact a request's nostr transport pays. */
  const findContactFor = React.useCallback(
    (request: CashuPaymentRequestMessageInfo): ContactRowLike | null => {
      const requestPubkeyHex = normalizePubkeyHex(request.transportPubkeyHex);
      if (!requestPubkeyHex) return null;
      return (
        contactsRef.current.find(
          (contact) =>
            decodeNpub(normalizeNpubIdentifier(contact.npub ?? "") ?? "") ===
            requestPubkeyHex,
        ) ?? null
      );
    },
    [contactsRef],
  );

  /** The request's recipient as a contact, saved if new; a new one opens unless `openIfNew` is false. */
  const ensureContactFor = React.useCallback(
    (
      request: CashuPaymentRequestMessageInfo,
      openIfNew: boolean,
    ): ContactRowLike | null => {
      const requestPubkeyHex = normalizePubkeyHex(request.transportPubkeyHex);
      if (!requestPubkeyHex) return null;
      const existing = findContactFor(request);
      if (existing?.id) return existing;

      const pubkey = parsePubkey(requestPubkeyHex);
      if (!pubkey) return null;
      const saved = saveNpubContact(encodeNpub(pubkey));
      if (!saved) return null;
      if (saved.created && openIfNew) openSavedContact(saved.npub);
      return saved.contact;
    },
    [findContactFor, openSavedContact, saveNpubContact],
  );

  /** The incoming message that carried this request, to reply to. */
  const findRequestMessage = React.useCallback(
    (
      request: CashuPaymentRequestMessageInfo,
      contactId: string,
    ): LocalNostrMessage | null => {
      const { requestId } = request;
      const encodedRequest = request.encodedRequest.trim();
      if (!contactId.trim() || (!requestId && !encodedRequest)) return null;
      const candidates = [
        ...chatMessages,
        ...nostrMessagesRecent,
        ...nostrMessagesLocal,
      ];
      for (let index = candidates.length - 1; index >= 0; index -= 1) {
        const message = candidates[index];
        if (message.contactId.trim() !== contactId.trim()) continue;
        if (message.direction.trim() !== "in") continue;
        if (!(message.rumorId ?? "").trim()) continue;
        const previous = parseCashuPaymentRequestMessage(message.content);
        if (!previous) continue;
        if (requestId && previous.requestId === requestId) return message;
        if (!requestId && previous.encodedRequest.trim() === encodedRequest)
          return message;
      }
      return null;
    },
    [chatMessages, nostrMessagesLocal, nostrMessagesRecent],
  );

  /** Whether a mint the wallet holds covers the request, so it need not go over Lightning. */
  const historyLoaded = useAtomValue(historyLoadedAtom);
  const transactionRecords = useAtomValue(transactionRecordsAtom);
  const walletOperations = useAtomValue(walletOperationsAtom);
  const canPayCashuRequest = React.useCallback(
    (request: CashuPaymentRequestMessageInfo): boolean => {
      // Another leg of the same request would pay it a second time.
      if (
        request.requestId !== null &&
        (!historyLoaded ||
          earlierPaymentOf(request, transactionRecords, walletOperations))
      )
        return true;
      // Whether a held mint supports the lock is only known by asking it; an invoice leg needs no lock.
      if (request.lockTo !== null) return false;
      const plan = planPaymentRequestMint({
        amount: request.amount ?? 1,
        acceptedMints: request.mintUrls,
        mintsAdvisory: request.mintsAdvisory,
        outsideMintFee: request.outsideMintFee,
        allowTestMints,
        balances,
        defaultMint,
        userMints: requestMints,
        sendFee: (mint, amount) =>
          sendFeeAllowance(
            getMintFeePpk(mintInfoByUrl.get(normalizeMintUrl(mint))?.feesJson),
            amount,
          ),
      });
      return plan._tag === "Direct" || plan._tag === "NeedsMintMove";
    },
    [
      allowTestMints,
      balances,
      defaultMint,
      historyLoaded,
      mintInfoByUrl,
      requestMints,
      transactionRecords,
      walletOperations,
    ],
  );

  const quote = React.useCallback(
    async (
      request: CashuPaymentRequestMessageInfo,
      amountSat: number,
      sourceMint?: MintUrl,
    ) => {
      if (commands === null) {
        setStatus(t("walletNotReady"));
        return null;
      }
      // The price waits for the whole wallet.
      if (!loaded) setStatus(t("walletStillRestoring"));
      return commands.quotePaymentRequest(request, amountSat, sourceMint);
    },
    [commands, loaded, setStatus, t],
  );

  const reportUnpayable = React.useCallback(
    (outcome: UnpayableQuote) => {
      switch (outcome._tag) {
        case "Insufficient":
        case "NeedsMintMove":
          reportShortfall(outcome);
          return;
        case "LockingUnsupported":
          setStatus(t("paymentRequestLockUnsupported"));
          return;
        case "Failed":
          setStatus(t(outcome.error.key));
          return;
      }
    },
    [reportShortfall, setStatus, t],
  );

  const pay = React.useCallback(
    async ({
      chat,
      isPaymentAuthorized,
      onPaid,
      quote: reviewedQuote,
      recipientDiffers,
      request,
    }: ReviewedCashuPaymentRequest) => {
      if (commands === null) {
        setStatus(t("walletNotReady"));
        return;
      }
      // Another operation can have started while the request was priced.
      if (refuseWhileBusy()) return;
      if (reviewedQuote._tag === "Lightning" && reviewedQuote.addsMint)
        touchMintInfo(reviewedQuote.targetMint, nowSeconds());

      const recipient =
        request.preferredTransport !== "nostr"
          ? null
          : chat !== null && !recipientDiffers
            ? chat.contact
            : // A caller with `onPaid` keeps the user where they are, e.g. on an on-chain transfer.
              ensureContactFor(request, onPaid === undefined);
      if (recipient === null && request.transportPostUrl === null) {
        setStatus(t("paymentRequestUnknownContact"));
        return;
      }
      const requestMessage =
        chat !== null && !recipientDiffers
          ? chat.message
          : recipient?.id
            ? findRequestMessage(request, recipient.id)
            : null;
      const overlayContact = paidOverlayContact(recipient);

      // On screen before the wallet is even asked, so the user sees the payment start at once.
      const sendingId = showPaymentSending({
        direction: "out",
        amountSat: reviewedQuote.amount,
        contact: overlayContact,
      });
      const outcome = await commands
        .payPaymentRequest({
          request,
          quote: reviewedQuote,
          recipient,
          replyContext: requestMessage ? replyContextOf(requestMessage) : null,
          ...(isPaymentAuthorized ? { isPaymentAuthorized } : {}),
        })
        .finally(() => dismissPaymentSending(sendingId));

      switch (outcome._tag) {
        case "Paid": {
          const name =
            (recipient?.name ?? "").trim() ||
            hostOf(request.transportPostUrl) ||
            request.description ||
            t("appTitle");
          showPaidOverlay(
            paymentCopy(
              outcome.queued ? t("paidQueuedTo") : t("paidSentTo"),
              formatDisplayedAmountParts(outcome.receipt.amount),
              name,
            ),
            {
              direction: "out",
              amountSat: outcome.receipt.amount,
              contact: overlayContact,
            },
          );
          rememberFirstPayment();
          if (onPaid) {
            onPaid(outcome.queued);
          } else if (outcome.contactId) openChat(outcome.contactId);
          return;
        }
        case "Failed":
          setStatus(
            outcome.movedTo !== null
              ? paymentCopy(
                  t("paymentRequestMovedNotPaid"),
                  formatDisplayedAmountParts(
                    reviewedQuote._tag === "Lightning"
                      ? reviewedQuote.moveAmount
                      : reviewedQuote.amount,
                  ),
                  formatMintHost(outcome.movedTo),
                )
              : t(outcome.error.key),
          );
          return;
        case "NetworkError":
          setStatus(t("payNetworkError"));
          return;
        case "AuthorizationChanged":
          setStatus(t("payApprovalChanged"));
          return;
        case "AlreadyQueued":
          setStatus(t("transactionPending"));
          return;
        case "MissingInbox":
          setStatus(t("noDmInbox"));
          return;
        case "MissingIdentity":
          setStatus(t("profileMissingNpub"));
          return;
        case "InvalidContact":
          setStatus(t("payFailed"));
          return;
        case "NoTransport":
          setStatus(t("paymentRequestNoTransport"));
          return;
        case "InsecureTransport":
          setStatus(t("paymentRequestInsecureTransport"));
          return;
        case "LockingUnsupported":
          setStatus(t("paymentRequestLockUnsupported"));
          return;
        case "Busy":
          setStatus(t("walletBusy"));
          return;
      }
    },
    [
      commands,
      dismissPaymentSending,
      ensureContactFor,
      findRequestMessage,
      formatDisplayedAmountParts,
      openChat,
      refuseWhileBusy,
      rememberFirstPayment,
      setStatus,
      showPaidOverlay,
      showPaymentSending,
      t,
      touchMintInfo,
    ],
  );

  const confirmation = useCashuPaymentRequestConfirmation({
    autoPayLimit,
    cashuIsBusy: walletOpRunning,
    pay,
    quote,
    reportUnpayable,
  });
  const { reviewCashuPaymentRequest } = confirmation;

  const startPayment = React.useCallback(
    (
      request: CashuPaymentRequestMessageInfo,
      chat: PendingCashuPaymentRequest["chat"],
      approval: PaymentRequestApproval,
      options: Pick<
        PendingCashuPaymentRequest,
        | "sourceMint"
        | "isPaymentAuthorized"
        | "onPaid"
        | "recipientName"
        | "summary"
      > = {},
    ) =>
      runForRequest(request, async () => {
        if (refuseWhileBusy()) return;

        // A request addressed to our own key is already satisfied by the funds in
        // this wallet. Complete it locally as a success instead of gift-wrapping a
        // cashu token to ourselves over nostr, which the inbox treats as an
        // own-echo and never auto-claims — that is what stranded the token as an
        // unclaimable "awaiting claim" transfer.
        const ownPubkeyHex = normalizePubkeyHex(decodeNpub(currentNpub ?? ""));
        if (ownPubkeyHex && ownPubkeyHex === request.transportPubkeyHex) {
          showPaidOverlay(
            paymentCopy(
              t("paymentRequestSelfPayment"),
              formatDisplayedAmountParts(request.amount ?? 0),
            ),
          );
          return;
        }
        // Requests without a transport are issue #622.
        if (
          request.transportPubkeyHex === null &&
          request.transportPostUrl === null
        ) {
          setStatus(t("paymentRequestNoTransport"));
          return;
        }

        const recipientDiffers =
          chat !== null && paysOutsideChat(request, chat.contact);
        const recipientName =
          options.recipientName || (findContactFor(request)?.name ?? "").trim();
        await reviewCashuPaymentRequest({
          request,
          chat,
          recipientDiffers,
          approval,
          ...options,
          ...(recipientName ? { recipientName } : {}),
        });
      }),
    [
      currentNpub,
      findContactFor,
      formatDisplayedAmountParts,
      refuseWhileBusy,
      reviewCashuPaymentRequest,
      runForRequest,
      setStatus,
      showPaidOverlay,
      t,
    ],
  );

  /** A scanned or pasted request; held to the auto-pay limit. */
  const payCashuPaymentRequest = React.useCallback(
    (request: CashuPaymentRequestMessageInfo) =>
      startPayment(request, null, "scan"),
    [startPayment],
  );

  /** The operator's payment for an on-chain send; the send screen showed the whole debit, so the tap there is the approval. */
  const payOnchainTransferPaymentRequest = React.useCallback(
    (
      request: CashuPaymentRequestMessageInfo,
      options: OnchainTransferPaymentOptions,
    ) => startPayment(request, null, "tap", options),
    [startPayment],
  );

  const onPayChatPaymentRequest = React.useCallback(
    async (
      message: LocalNostrMessage,
      request: CashuPaymentRequestMessageInfo,
    ) => {
      if (!selectedChatContact || selectedChatContact.isUnknownContact) return;
      if (!selectedContact) return;
      const chat = { message: { ...message }, contact: { ...selectedContact } };
      const isPaymentAuthorized = () =>
        isCurrentChatPaymentRequest(
          chat.message,
          request,
          chat.contact,
          latestMessages(),
          contactsRef.current.find(
            (contact) => contact.id === chat.contact.id,
          ) ?? null,
        );
      if (!isPaymentAuthorized()) {
        setStatus(t("paymentRequestChanged"));
        return;
      }
      await startPayment({ ...request }, chat, "tap", { isPaymentAuthorized });
    },
    [
      contactsRef,
      latestMessages,
      selectedChatContact,
      selectedContact,
      setStatus,
      startPayment,
      t,
    ],
  );

  const {
    confirmCashuPaymentRequest: confirmPending,
    enterCashuPaymentRequestAmount: enterAmount,
    pendingCashuPaymentRequestConfirmation: pending,
  } = confirmation;
  const confirmCashuPaymentRequest = React.useCallback(async () => {
    if (pending) await runForRequest(pending.request, confirmPending);
  }, [confirmPending, pending, runForRequest]);
  const enterCashuPaymentRequestAmount = React.useCallback(
    async (amountSat: number) => {
      if (pending)
        await runForRequest(pending.request, () => enterAmount(amountSat));
    },
    [enterAmount, pending, runForRequest],
  );

  return {
    canPayCashuRequest,
    closeCashuPaymentRequestConfirmation:
      confirmation.closeCashuPaymentRequestConfirmation,
    confirmCashuPaymentRequest,
    enterCashuPaymentRequestAmount,
    onPayChatPaymentRequest,
    payCashuPaymentRequest,
    payOnchainTransferPaymentRequest,
    pendingCashuPaymentRequestConfirmation: pending,
  };
};
