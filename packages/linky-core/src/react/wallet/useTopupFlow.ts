import { transactionIdForQuote } from "@linky-fit/linksync";
import type {
  StoredOperation,
  TopupError,
  TopupQuote,
} from "@linky-fit/linkshu";
import type { PaidOverlayDetails } from "../../lib/paidOverlay";
import { useAtom, useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { Option, Result } from "effect";
import { AsyncResult } from "effect/reactivity";
import React from "react";
import { useLatest } from "../useLatest";
import {
  buildBip321PaymentUri,
  PaymentRequestId,
} from "@linky-fit/linkshu/payment-request";
import { reportAppLog } from "../../inspector/appLog";
import { makeLocalId } from "../../utils/validation";
import type { DisplayAmountParts } from "../../utils/displayAmounts";
import { getLightningInvoicePreview } from "@linky-fit/linkshu";
import { normalizeMintUrl } from "../../utils/mint";
import { describeTaggedCashuError } from "../../lib/cashuStoredError";
import { buildCashuPaymentRequestMessage } from "../../lib/paymentRequestMessage";
import type { LoggedPaymentEventParams } from "../../types/appTypes";
import {
  useResumeOnLaunchAndOnline,
  type SubscribeReconnect,
} from "./useResumeOnLaunchAndOnline";
import type {
  CashuTopupHandle,
  ResumePendingCashuTopups,
  StartCashuTopup,
} from "../../state/linkshu/commands";
import type { Translate } from "../../i18n/index";
import {
  activeTopupAtom,
  isChoosingTopupMint,
  topupAmountAtom,
  topupInvoiceAttemptAtom,
  topupInvoiceBusyAtom,
  topupInvoiceCashuRequestAtom,
  topupInvoiceErrorAtom,
  topupInvoiceQrPayloadAtom,
  topupNoteAtom,
  claimingRequestAtom,
} from "../../state/wallet/topup";
import { npubCashAdoptingQuotesAtom } from "../../state/wallet/npubCash";
import {
  isRequestPaidInFull,
  type ReceivedSatByRequestId,
} from "../../lib/paymentRequestStatus";

/** A watcher that gave up is resumed after a pause, doubled while its mint stays down. */
const FIRST_RESUME_DELAY_MS = 30_000;
const MAX_RESUME_DELAY_MS = 5 * 60_000;

/**
 * A lightning-address quote another device is adopting is minted within a
 * moment, so only a topup still pending after this is watched here too.
 * Topups that sync in meanwhile share the running delay.
 */
const SYNCED_TOPUP_DELAY_MS = 5_000;

const describeTopupError = (error: TopupError): string =>
  describeTaggedCashuError(error) ?? error._tag;

export interface UseTopupFlowParams {
  defaultMintUrl: string | null;
  formatDisplayedAmountParts: (amountSat: number) => DisplayAmountParts;
  /** Leaves the invoice screen for the wallet once its topup got paid. */
  leaveInvoice: () => void;
  logPaymentEvent: (event: LoggedPaymentEventParams) => void;
  /** Live wallet operations: a pending topup that syncs in is resumed. */
  operations: ReadonlyArray<StoredOperation>;
  receivedSatByRequestId: ReceivedSatByRequestId;
  /** The user's mints the QR's cashu request offers after the topup's own. */
  requestMintUrls: readonly string[];
  /** Null until the linkshu runtime is composed (seed + owners resolved). */
  resumePendingCashuTopups: ResumePendingCashuTopups | null;
  routeKind: string;
  showPaidOverlay: (title?: string, details?: PaidOverlayDetails) => void;
  /** Null until the linkshu runtime is composed (seed + owners resolved). */
  startCashuTopup: StartCashuTopup | null;
  /** Fires when the device can reach the network again. */
  subscribeReconnect: SubscribeReconnect;
  t: Translate;
  topupRecipientNprofile: string | null;
}

/**
 * Entering the invoice route without a default mint shows a Cashu request only.
 * With a default, linkshu starts a Lightning topup alongside the request.
 * Its settlement poll completes it in the background even
 * after navigating away, and interrupted topups self-recover through
 * `resumePending` when the runtime comes up, whenever the browser comes back
 * online, when a pending topup syncs in from another device, and after a
 * pause when a watcher gave up on its mint. Pending quotes are retired only by
 * the mint's own answer.
 */
export const useTopupFlow = ({
  defaultMintUrl,
  formatDisplayedAmountParts,
  leaveInvoice,
  logPaymentEvent,
  operations,
  receivedSatByRequestId,
  requestMintUrls,
  resumePendingCashuTopups,
  routeKind,
  showPaidOverlay,
  startCashuTopup,
  subscribeReconnect,
  t,
  topupRecipientNprofile,
}: UseTopupFlowParams) => {
  const [activeTopup, setActiveTopup] = useAtom(activeTopupAtom);
  const [topupAmount, setTopupAmount] = useAtom(topupAmountAtom);
  const [topupNote, setTopupNote] = useAtom(topupNoteAtom);
  const invoiceAttempt = useAtomValue(topupInvoiceAttemptAtom);
  const setTopupInvoiceError = useAtomSet(topupInvoiceErrorAtom);
  const setTopupInvoiceIsBusy = useAtomSet(topupInvoiceBusyAtom);
  const setTopupInvoiceQrPayload = useAtomSet(topupInvoiceQrPayloadAtom);
  const setTopupInvoiceCashuRequest = useAtomSet(topupInvoiceCashuRequestAtom);
  const topupPaidNavTimerRef = React.useRef<ReturnType<
    typeof setTimeout
  > | null>(null);

  React.useEffect(
    () => () => {
      if (topupPaidNavTimerRef.current !== null) {
        clearTimeout(topupPaidNavTimerRef.current);
      }
      topupPaidNavTimerRef.current = null;
    },
    [],
  );

  const activeTopupRef = useLatest(activeTopup);
  const routeKindRef = useLatest(routeKind);
  const leaveInvoiceRef = useLatest(leaveInvoice);
  const tRef = useLatest(t);

  /** Quotes already celebrated, so a second signal cannot double-finalize. */
  const finalizedQuoteIdsRef = React.useRef<Set<string>>(new Set());
  /** Quotes with a live completion continuation attached. */
  const watchedQuoteIdsRef = React.useRef<Set<string>>(new Set());
  /** `mint|amount|note` of the start request currently being applied. */
  const startedKeyRef = React.useRef<string | null>(null);
  /** The note typed for each quote; a resumed quote has only its invoice. */
  const noteByQuoteIdRef = React.useRef<Map<string, string>>(new Map());

  /** Takes the invoice screen down once its topup got paid either way. */
  const closeActiveTopup = React.useCallback(
    (quote: TopupQuote | null) => {
      const active = activeTopupRef.current;
      if (active === null || active.quote?.quoteId !== quote?.quoteId) return;
      setActiveTopup(null);
      setTopupAmount("");
      setTopupNote("");
      startedKeyRef.current = null;
      if (routeKindRef.current !== "topupInvoice") return;
      if (topupPaidNavTimerRef.current !== null) {
        clearTimeout(topupPaidNavTimerRef.current);
      }
      topupPaidNavTimerRef.current = setTimeout(() => {
        topupPaidNavTimerRef.current = null;
        // The user may have navigated elsewhere during the celebration delay;
        // yanking them to the wallet then would stomp their navigation.
        if (routeKindRef.current !== "topupInvoice") return;
        leaveInvoiceRef.current();
      }, 1400);
    },
    [
      activeTopupRef,
      leaveInvoiceRef,
      routeKindRef,
      setActiveTopup,
      setTopupAmount,
      setTopupNote,
    ],
  );

  const adoptingQuotes = Option.getOrNull(
    AsyncResult.value(useAtomValue(npubCashAdoptingQuotesAtom)),
  );
  const completeTopup = React.useCallback(
    (quote: TopupQuote, gainedToken: string | null) => {
      if (finalizedQuoteIdsRef.current.has(quote.quoteId)) return;
      finalizedQuoteIdsRef.current.add(quote.quoteId);
      // A lightning-address payment the npub.cash sweep began adopting; the sweep reports it.
      if (adoptingQuotes?.has(quote.mint, quote.quoteId)) return;

      const invoicePreview = getLightningInvoicePreview(quote.invoice);
      logPaymentEvent({
        amount: quote.amount,
        details: {
          ...(gainedToken ? { gainedToken } : {}),
          lightningInvoice: quote.invoice,
        },
        direction: "in",
        method: "lightning_invoice",
        mint: quote.mint,
        note:
          noteByQuoteIdRef.current.get(quote.quoteId) ??
          invoicePreview?.description ??
          null,
        status: "ok",
        transactionId: transactionIdForQuote(
          "topup",
          quote.mint,
          quote.quoteId,
        ),
        unit: "sat",
      });

      const displayAmount = formatDisplayedAmountParts(quote.amount);
      showPaidOverlay(
        t("topupOverlay")
          .replace(
            "{amount}",
            `${displayAmount.approxPrefix}${displayAmount.amountText}`,
          )
          .replace("{unit}", displayAmount.unitLabel),
        { direction: "in", amountSat: quote.amount },
      );
      closeActiveTopup(quote);
    },
    [
      adoptingQuotes,
      closeActiveTopup,
      formatDisplayedAmountParts,
      logPaymentEvent,
      showPaidOverlay,
      t,
    ],
  );

  const resumeRef = React.useRef<(() => void) | null>(null);
  const resumeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const resumeDelayRef = React.useRef(FIRST_RESUME_DELAY_MS);

  // One timer for all quotes, because one resume watches every pending quote again.
  const resumeLater = React.useCallback(() => {
    if (resumeRef.current === null || resumeTimerRef.current !== null) return;
    resumeTimerRef.current = setTimeout(() => {
      resumeTimerRef.current = null;
      resumeRef.current?.();
    }, resumeDelayRef.current);
    resumeDelayRef.current = Math.min(
      resumeDelayRef.current * 2,
      MAX_RESUME_DELAY_MS,
    );
  }, []);

  /** A mint that answers starts the pauses over, for a resume already waiting too. */
  const resetResumeDelay = React.useCallback(() => {
    resumeDelayRef.current = FIRST_RESUME_DELAY_MS;
    if (resumeTimerRef.current === null) return;
    clearTimeout(resumeTimerRef.current);
    resumeTimerRef.current = null;
    resumeLater();
  }, [resumeLater]);

  const failTopup = React.useCallback(
    (quote: TopupQuote, error: TopupError) => {
      console.warn("[linky][topup] topup ended without minting", {
        error: error._tag,
        mint: quote.mint,
      });
      switch (error._tag) {
        case "QuoteExpired":
          if (activeTopupRef.current?.quote?.quoteId !== quote.quoteId) return;
          setActiveTopup(null);
          startedKeyRef.current = null;
          return;
        case "QuoteAlreadyIssued":
          // Only a paid quote is issued, and the wallet that minted it reports the payment.
          closeActiveTopup(quote);
          return;
        case "MintUnreachable":
        case "MintRejected":
        case "CounterLockTimeout":
          // The quote is still pending and may be paid, so its invoice stays up.
          resumeLater();
      }
    },
    [activeTopupRef, closeActiveTopup, resumeLater, setActiveTopup],
  );

  const completeTopupRef = useLatest(completeTopup);
  const failTopupRef = useLatest(failTopup);

  const watchTopup = React.useCallback(
    (handle: CashuTopupHandle) => {
      const quoteId = handle.quote.quoteId;
      if (watchedQuoteIdsRef.current.has(quoteId)) return;
      watchedQuoteIdsRef.current.add(quoteId);
      void handle.completion
        .then((result) => {
          if (Result.isSuccess(result)) {
            completeTopupRef.current(handle.quote, result.success.tokenText);
          } else {
            failTopupRef.current(handle.quote, result.failure);
          }
        })
        .catch(() => {
          // Runtime shut down mid-flight; the pending record resumes later.
        })
        .finally(() => {
          watchedQuoteIdsRef.current.delete(quoteId);
        });
    },
    [completeTopupRef, failTopupRef],
  );

  const resume = React.useMemo(() => {
    if (resumePendingCashuTopups === null) return null;
    return () => {
      void resumePendingCashuTopups()
        .then((handles) => {
          for (const handle of handles) watchTopup(handle);
        })
        .catch((error: unknown) => {
          console.warn("[linky][topup] resumePending failed", error);
        });
    };
  }, [resumePendingCashuTopups, watchTopup]);
  React.useEffect(() => {
    resumeRef.current = resume;
    resumeDelayRef.current = FIRST_RESUME_DELAY_MS;
    return () => {
      resumeRef.current = null;
      if (resumeTimerRef.current !== null) clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    };
  }, [resume]);
  useResumeOnLaunchAndOnline(resume, subscribeReconnect);

  const pendingTopups = React.useMemo(
    () =>
      operations
        .filter(({ kind, status }) => kind === "topup" && status === "pending")
        // A slot that syncs in later may lead to proofs a watcher gave up on.
        .map(({ id, counter }) => `${id}:${counter}`)
        .sort()
        .join(","),
    [operations],
  );
  const pendingTopupsRef = useLatest(pendingTopups);
  /** Pending topups a resume has already covered; linkshu keeps one watcher per quote. */
  const [resumedTopups, setResumedTopups] = React.useState("");
  const unwatchedTopup =
    pendingTopups !== "" &&
    pendingTopups
      .split(",")
      .some((topup) => !resumedTopups.split(",").includes(topup));
  // Other topups coming and going must not restart the delay.
  React.useEffect(() => {
    if (resume === null || !unwatchedTopup) return;
    const timer = setTimeout(() => {
      setResumedTopups(pendingTopupsRef.current);
      resume();
    }, SYNCED_TOPUP_DELAY_MS);
    return () => clearTimeout(timer);
  }, [pendingTopupsRef, resume, unwatchedTopup]);

  const claimingRequest = useAtomValue(claimingRequestAtom);
  const paidByCashu =
    activeTopup !== null &&
    isRequestPaidInFull(
      receivedSatByRequestId,
      activeTopup.requestId,
      activeTopup.amountSat,
      activeTopup.mintUrls,
    );

  React.useEffect(() => {
    // A claim can finish before history updates. Keep its QR across a default change.
    if (routeKind !== "topupInvoice" || paidByCashu) return;
    if (activeTopup && claimingRequest === activeTopup.requestId) return;

    const amountSat = Number.parseInt(topupAmount.trim(), 10);
    if (!Number.isFinite(amountSat) || amountSat <= 0) {
      setTopupInvoiceError(null);
      setTopupInvoiceIsBusy(false);
      return;
    }

    const mint = normalizeMintUrl(defaultMintUrl) || null;

    const note = topupNote.trim() || null;
    // A failed start keeps its key, so retrying takes the user's Retry, a
    // changed amount or a route re-entry — never an effect-rerun loop of
    // fresh quotes.
    const requestKey = `${invoiceAttempt}|${mint}|${amountSat}|${note ?? ""}`;
    const current =
      activeTopup !== null &&
      activeTopup.amountSat === amountSat &&
      activeTopup.mint === mint &&
      activeTopup.note === note
        ? activeTopup
        : null;
    if (
      current !== null &&
      // A request still waiting for its quote is done only while that quote is asked for.
      (current.quote !== null ||
        mint === null ||
        startedKeyRef.current === requestKey)
    ) {
      return;
    }

    if (!mint) {
      startedKeyRef.current = null;
      setTopupInvoiceError(null);
      setTopupInvoiceIsBusy(false);
      const requestId = PaymentRequestId.make(makeLocalId());
      reportAppLog({
        tag: "topup.cashuRequestCreated",
        summary: "Created a Cashu payment request without a Lightning invoice",
        links: { paymentRequest: requestId },
        payload: { amountSat },
      });
      setActiveTopup({
        amountSat,
        mint: null,
        note,
        quote: null,
        requestId,
        mintUrls: requestMintUrls,
      });
      return;
    }
    if (!startCashuTopup) return;

    if (startedKeyRef.current === requestKey) return;
    startedKeyRef.current = requestKey;
    // The cashu request needs no mint round trip, so its QR shows while the
    // quote is created; the same request id then rides in the universal QR.
    // A retry keeps it too, as someone may be paying the request already.
    const pending = current ?? {
      amountSat,
      mint,
      note,
      quote: null,
      requestId: PaymentRequestId.make(makeLocalId()),
      mintUrls: [...new Set([mint, ...requestMintUrls])],
    };
    setActiveTopup(pending);
    setTopupInvoiceError(null);
    setTopupInvoiceIsBusy(true);

    void startCashuTopup({
      amountSat,
      mint,
      ...(note ? { description: note } : {}),
    }).then(
      (outcome) => {
        if (Result.isSuccess(outcome)) {
          if (note)
            noteByQuoteIdRef.current.set(outcome.success.quote.quoteId, note);
          resetResumeDelay();
          watchTopup(outcome.success);
        }
        // A newer request supersedes this one; the quote stays watched.
        if (startedKeyRef.current !== requestKey) return;
        if (Result.isSuccess(outcome)) {
          setActiveTopup({ ...pending, quote: outcome.success.quote });
        } else {
          setTopupInvoiceError(
            `${tRef.current("topupInvoiceFailed")}: ${describeTopupError(outcome.failure)}`,
          );
        }
        setTopupInvoiceIsBusy(false);
      },
      (error: unknown) => {
        if (startedKeyRef.current !== requestKey) return;
        console.warn("[linky][topup] topup start failed", error);
        setTopupInvoiceError(tRef.current("topupInvoiceFailed"));
        setTopupInvoiceIsBusy(false);
      },
    );
  }, [
    activeTopup,
    claimingRequest,
    paidByCashu,
    defaultMintUrl,
    invoiceAttempt,
    routeKind,
    setActiveTopup,
    setTopupInvoiceError,
    setTopupInvoiceIsBusy,
    requestMintUrls,
    resetResumeDelay,
    startCashuTopup,
    tRef,
    topupAmount,
    topupNote,
    watchTopup,
  ]);

  React.useEffect(() => {
    if (routeKind !== "topupInvoice" || activeTopup === null) {
      setTopupInvoiceQrPayload(null);
      setTopupInvoiceCashuRequest(null);
      return;
    }

    const invoice = activeTopup.quote?.invoice ?? null;
    const cashuRequest = topupRecipientNprofile
      ? buildCashuPaymentRequestMessage({
          amount: activeTopup.amountSat,
          description: activeTopup.note,
          mintUrls: [...activeTopup.mintUrls],
          recipientNprofile: topupRecipientNprofile,
          requestId: activeTopup.requestId,
        })
      : null;
    const payload =
      invoice && cashuRequest
        ? (buildBip321PaymentUri({ creq: cashuRequest, lightning: invoice }) ??
          invoice)
        : (invoice ?? cashuRequest);
    setTopupInvoiceCashuRequest(cashuRequest);
    setTopupInvoiceQrPayload(payload);
  }, [
    activeTopup,
    routeKind,
    setTopupInvoiceCashuRequest,
    setTopupInvoiceQrPayload,
    topupRecipientNprofile,
  ]);

  React.useEffect(() => {
    if (routeKind === "topupInvoice") return;
    startedKeyRef.current = null;
    setTopupInvoiceError(null);
    setTopupInvoiceIsBusy(false);
    if (isChoosingTopupMint(routeKind)) return;
    if (activeTopupRef.current?.quote === null) setActiveTopup(null);
    if (routeKind !== "topup" && !activeTopupRef.current?.quote) {
      setTopupAmount("");
      setTopupNote("");
    }
  }, [
    activeTopupRef,
    routeKind,
    setActiveTopup,
    setTopupAmount,
    setTopupInvoiceError,
    setTopupInvoiceIsBusy,
    setTopupNote,
  ]);

  // The QR's cashu request is paid once payloads naming its request id
  // brought in its amount; the receive already celebrated it, and the unpaid
  // quote is retired later by linkshu on the mint's own answer.
  React.useEffect(() => {
    if (!activeTopup || !paidByCashu) return;
    reportAppLog({
      tag: "topup.paidByCashuRequest",
      summary: "A cashu payment of the topup QR's request arrived",
      links: {
        paymentRequest: activeTopup.requestId,
        ...(activeTopup.quote ? { quote: activeTopup.quote.quoteId } : {}),
      },
      payload: null,
    });
    closeActiveTopup(activeTopup.quote);
  }, [activeTopup, closeActiveTopup, paidByCashu]);

  /**
   * Starts a topup that never touches the invoice-page state — for flows
   * that hand the invoice elsewhere (LNURL withdraw). Completion still shows
   * the paid overlay and logs the payment event.
   */
  const startBackgroundTopup = React.useCallback(
    async (args: {
      amountSat: number;
      mint: string;
    }): Promise<Result.Result<TopupQuote, string>> => {
      if (startCashuTopup === null) {
        return Result.fail(t("topupInvoiceFailed"));
      }
      const outcome = await startCashuTopup(args);
      if (Result.isFailure(outcome)) {
        return Result.fail(describeTopupError(outcome.failure));
      }
      watchTopup(outcome.success);
      return Result.succeed(outcome.success.quote);
    },
    [startCashuTopup, t, watchTopup],
  );

  return { startBackgroundTopup };
};

/** The topup screens' view of the flow `useTopupFlow` runs. */
export const useTopupInvoice = () => {
  const [topupAmount, setTopupAmount] = useAtom(topupAmountAtom);
  const [topupNote, setTopupNote] = useAtom(topupNoteAtom);
  const activeTopup = useAtomValue(activeTopupAtom);
  const topupInvoiceCashuRequest = useAtomValue(topupInvoiceCashuRequestAtom);
  const topupInvoiceError = useAtomValue(topupInvoiceErrorAtom);
  const topupInvoiceIsBusy = useAtomValue(topupInvoiceBusyAtom);
  const topupInvoiceQrPayload = useAtomValue(topupInvoiceQrPayloadAtom);
  const setInvoiceAttempt = useAtomSet(topupInvoiceAttemptAtom);
  const retryInvoice = React.useCallback(
    () => setInvoiceAttempt((attempt) => attempt + 1),
    [setInvoiceAttempt],
  );
  return {
    retryInvoice,
    setTopupAmount,
    setTopupNote,
    topupAmount,
    topupNote,
    cashuOnly: activeTopup?.mint === null,
    topupInvoice: activeTopup?.quote?.invoice ?? null,
    topupInvoiceCashuRequest,
    topupInvoiceError,
    topupInvoiceIsBusy,
    topupInvoiceQrPayload,
    topupMintUrl: activeTopup?.mint ?? null,
  };
};
