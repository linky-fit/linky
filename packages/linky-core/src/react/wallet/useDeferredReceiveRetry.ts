import type { ReviewToken } from "../../state/wallet/mintTrust";
import type { DeferredReceiveResult } from "@linky-fit/linkshu";
import React from "react";
import type { RunQueuedTask } from "../../state/wallet/opQueue";
import { reportAppLog } from "../../inspector/appLog";
import { useLatest } from "../useLatest";
import type { Translate } from "../../i18n/index";
import type { DisplayAmountParts } from "../../utils/displayAmounts";
import { getUnknownErrorMessage } from "../../utils/unknown";
import type { PaidOverlayDetails } from "../../lib/paidOverlay";
import { touchReceivingMint } from "../../lib/receivingMint";
import type { ReceivingMintBookkeeping } from "../../lib/receivingMint";
import { cashuReceiveEvent } from "../../lib/cashuReceiveEvent";
import type { FindTokenSource } from "./useTokenSource";
import type { LoggedPaymentEventParams } from "../../types/appTypes";
import type { ResumeDeferredCashuReceives } from "../../state/linkshu/commands";
import {
  useResumeOnLaunchAndOnline,
  type SubscribeReconnect,
} from "./useResumeOnLaunchAndOnline";

const FIRST_RETRY_MS = 30_000;
const MAX_RETRY_MS = 10 * 60_000;

export interface UseDeferredReceiveRetryParams extends ReceivingMintBookkeeping {
  /** Pending deferred receives; the backoff timer runs only while there are some. */
  deferredCount: number;
  findTokenSource: FindTokenSource;
  reviewToken?: (receipt: ReviewToken) => boolean;
  runQueued: RunQueuedTask;
  formatDisplayedAmountParts: (amountSat: number) => DisplayAmountParts;
  logPaymentEvent: (event: LoggedPaymentEventParams) => void;
  /** Startup network work may begin: online, once the first screen settled. */
  onlineReady: boolean;
  rememberCashuTokenKnown: (...tokens: readonly string[]) => void;
  /** Null until the linkshu runtime is composed (seed + owners resolved). */
  resumeDeferredCashuReceives: ResumeDeferredCashuReceives | null;
  showPaidOverlay: (title?: string, details?: PaidOverlayDetails) => void;
  /** Fires when the device can reach the network again. */
  subscribeReconnect: SubscribeReconnect;
  t: Translate;
}

/**
 * Receives tokens kept because their mint could not be used: linkshu
 * `Receive.resumeDeferred` runs once startup network work may begin
 * (`useDeferredOnlineReady`), whenever the browser comes back online, and on
 * a backoff (30 s doubling to 10 min) while deferrals stay pending. One pass
 * runs at a time, in the wallet queue like every other receive. Each token that
 * lands enters the history at once, before the pass waits on the next mint; one
 * overlay announces the pass's sat total; any other outcome reaches only the inspector (a swap that failed
 * transiently leaves a failed receive, which the next launch resumes as
 * quietly: chat auto-accept when a message carries the token, and
 * `useInterruptedReceiveRecovery` otherwise).
 */
export const useDeferredReceiveRetry = ({
  deferredCount,
  findTokenSource,
  reviewToken,
  formatDisplayedAmountParts,
  isMintDeleted,
  logPaymentEvent,
  mintInfoByUrl,
  onlineReady,
  refreshMintInfo,
  rememberCashuTokenKnown,
  resumeDeferredCashuReceives,
  runQueued,
  showPaidOverlay,
  subscribeReconnect,
  t,
  touchMintInfo,
}: UseDeferredReceiveRetryParams): void => {
  const recordReceived = React.useCallback(
    ({ receipt, tokenText }: DeferredReceiveResult) => {
      if (receipt === null) return;
      logPaymentEvent(cashuReceiveEvent(receipt, findTokenSource(tokenText)));
      rememberCashuTokenKnown(receipt.tokenText);
      touchReceivingMint(receipt.mint, {
        isMintDeleted,
        mintInfoByUrl,
        refreshMintInfo,
        touchMintInfo,
      });
    },
    [
      findTokenSource,
      isMintDeleted,
      logPaymentEvent,
      mintInfoByUrl,
      refreshMintInfo,
      rememberCashuTokenKnown,
      touchMintInfo,
    ],
  );

  const announceReceived = React.useCallback(
    (results: ReadonlyArray<DeferredReceiveResult>) => {
      const received = results.flatMap(({ receipt, tokenText }) =>
        receipt === null
          ? []
          : [{ receipt, source: findTokenSource(tokenText) }],
      );
      // The overlay shows sat, like the wallet's other totals.
      const satReceipts = received.filter(
        ({ receipt, source }) =>
          !reviewToken?.({
            id: receipt.operationId,
            mint: receipt.mint,
            amount: receipt.amount,
            unit: receipt.unit,
            proofIds: receipt.proofIds ?? [],
            contactId: source?.contactId ?? null,
          }) && receipt.unit === "sat",
      );
      if (satReceipts.length === 0) return;
      const total = satReceipts.reduce(
        (sum, { receipt }) => sum + receipt.amount,
        0,
      );
      const amount = formatDisplayedAmountParts(total);
      showPaidOverlay(
        t("paidReceived")
          .replace("{amount}", `${amount.approxPrefix}${amount.amountText}`)
          .replace("{unit}", amount.unitLabel),
        { direction: "in", amountSat: total },
      );
    },
    [
      findTokenSource,
      formatDisplayedAmountParts,
      showPaidOverlay,
      reviewToken,
      t,
    ],
  );

  // Read through a ref so a new translation or amount format does not start
  // another pass.
  const announceReceivedRef = useLatest(announceReceived);
  const recordReceivedRef = useLatest(recordReceived);
  const passRef = React.useRef<Promise<void> | null>(null);
  const resume = React.useMemo(() => {
    if (!onlineReady || resumeDeferredCashuReceives === null) return null;
    return (): Promise<void> => {
      passRef.current ??= runQueued(
        () =>
          resumeDeferredCashuReceives((result) =>
            recordReceivedRef.current(result),
          ),
        { background: true },
      )
        .then((results) => announceReceivedRef.current(results))
        .catch((error: unknown) => {
          reportAppLog({
            tag: "receive.resumeDeferredRejected",
            summary: "A retry of tokens kept for their mint stopped early",
            payload: {
              error: getUnknownErrorMessage(error, "resumeDeferred failed"),
            },
          });
        })
        .finally(() => {
          passRef.current = null;
        });
      return passRef.current;
    };
  }, [
    announceReceivedRef,
    onlineReady,
    recordReceivedRef,
    resumeDeferredCashuReceives,
    runQueued,
  ]);

  useResumeOnLaunchAndOnline(resume, subscribeReconnect);

  const hasDeferred = deferredCount > 0;
  React.useEffect(() => {
    if (!hasDeferred || resume === null) return;
    let cancelled = false;
    let delay = FIRST_RETRY_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleNext = (): void => {
      timer = setTimeout(() => {
        delay = Math.min(delay * 2, MAX_RETRY_MS);
        void resume().then(() => {
          if (!cancelled) scheduleNext();
        });
      }, delay);
    };
    scheduleNext();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [hasDeferred, resume]);
};
