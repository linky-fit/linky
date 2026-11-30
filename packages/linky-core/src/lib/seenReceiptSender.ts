import {
  seenReceiptUpTo,
  type ObservedMessage,
  type SeenWindow,
} from "./observedReadState";

/** The open conversation as a seen receipt is computed from it. */
export interface SeenReceiptView {
  readonly messages: ReadonlyArray<ObservedMessage>;
  readonly observedIds: ReadonlySet<string>;
  /** The receipts-enabled baseline every receipt starts after. */
  readonly sinceSec: number;
}

export interface SeenReceiptSenderDeps {
  /** The windows the peer got from this identity's receipts, on any device. */
  readonly confirmed: () => ReadonlyArray<SeenWindow>;
  readonly record: (window: SeenWindow) => void;
  /**
   * Publishes the window `windowNow` returns right before the first publish,
   * or nothing when it returns null; true once a relay accepted the peer's copy.
   */
  readonly send: (windowNow: () => SeenWindow | null) => Promise<boolean>;
  /** Runs `retry` after `delayMs`; returns its cancel. */
  readonly schedule: (retry: () => void, delayMs: number) => () => void;
}

export interface SeenReceiptSender {
  /** The conversation as it stands, or null while it is not watched. */
  readonly update: (view: SeenReceiptView | null) => void;
}

/** Waits before each retry of a failed send; after the last one only a new observation sends again. */
export const SEEN_RECEIPT_RETRY_DELAYS_MS = [2_000, 5_000, 15_000] as const;

/**
 * Sends one seen receipt at a time to one peer, each from the view as it
 * stands when the receipt goes on the wire, looks again once one settles, and
 * retries a failed one a few times while the conversation is watched.
 */
export const makeSeenReceiptSender = (
  deps: SeenReceiptSenderDeps,
): SeenReceiptSender => {
  let view: SeenReceiptView | null = null;
  let sending = false;
  let failures = 0;
  let cancelRetry: (() => void) | null = null;

  const windowNow = (): SeenWindow | null => {
    if (view === null) return null;
    const seenUpToSec = seenReceiptUpTo(
      view.messages,
      view.observedIds,
      view.sinceSec,
      deps.confirmed(),
    );
    return seenUpToSec === null
      ? null
      : { sinceSec: view.sinceSec, seenUpToSec };
  };

  const scheduleRetry = () => {
    const delayMs = SEEN_RECEIPT_RETRY_DELAYS_MS[failures - 1];
    if (view === null || delayMs === undefined) return;
    cancelRetry = deps.schedule(() => {
      cancelRetry = null;
      trySend();
    }, delayMs);
  };

  const trySend = () => {
    if (sending || windowNow() === null) return;
    cancelRetry?.();
    cancelRetry = null;
    sending = true;
    let asked = false;
    let published: SeenWindow | null = null;
    void deps
      .send(() => {
        asked = true;
        published = windowNow();
        return published;
      })
      .then((accepted) => {
        sending = false;
        if (accepted && published !== null) {
          failures = 0;
          deps.record(published);
        } else if (!asked || published !== null) {
          failures += 1;
          return scheduleRetry();
        }
        trySend();
      });
  };

  return {
    update: (next) => {
      view = next;
      if (view !== null) return trySend();
      cancelRetry?.();
      cancelRetry = null;
    },
  };
};
