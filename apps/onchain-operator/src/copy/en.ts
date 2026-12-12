import type { SendError } from "@linky-fit/linkshu";
import type { OperatorTransferStatus } from "@linky-fit/onchain-transfer";
import * as T from "../domain";
import type {
  CashuSendFailure,
  LightningFailure,
  TransferActionFailure,
} from "../services";
export type StatusKey =
  | OperatorTransferStatus
  | "requested"
  | "closedCompleted"
  | "closedCancelled";
export const statusKey = (t: T.OperatorTransfer): StatusKey =>
  t.closedByHand === "completed"
    ? "closedCompleted"
    : t.closedByHand === "cancelled"
      ? "closedCancelled"
      : (T.transferStatus(t) ?? "requested");
export const transferTitle = (t: T.OperatorTransfer) =>
  T.isAmountUnknown(t)
    ? copy.direction[t.direction]
    : `${copy.direction[t.direction]} · ${T.formatSats(T.transferTerms(t).amount)}`;
export const messageText = (text: string, mintUrl: string) => {
  const c = T.messageContent(text);
  if (c._tag === "text") return c.text;
  return T.isTransferEcash(c, mintUrl)
    ? `Cashu ${T.formatSats(c.amount)}${c.requestId !== null ? " for a transfer" : ""}`
    : `Cashu ${c.amount} ${c.unit ?? "?"} at ${c.mint ?? "?"}: not the transfer mint's sats, so it pays no transfer`;
};
const MINT_DOWN = "The mint is not responding; try again.";
const MINT_REFUSED = "The mint refused to create the token.";
const failText: Record<string, string> = {
  unknownTransfer: "This transfer is not on this device.",
  notAllowed: "The transfer has moved on; this step no longer applies.",
  noProfile: "Save the profile with your xpub first.",
  invalidTxid: "A transaction id is 64 hexadecimal characters.",
  txUnavailable:
    "The transaction is not on the Esplora server (yet); try again shortly.",
  addressUnchecked:
    "The Esplora server could not show an unused deposit address; try again shortly.",
  txidReused: "Another transfer already settled with this transaction.",
  depositShort:
    "Less than the amount plus the fee arrived; refund it or settle it in the chat.",
  inFlight: "Cashu for this transfer is already on its way.",
  noTransport: "The user's payment request names no Nostr transport.",
};
const sendErr: Record<SendError["_tag"], string> = {
  InsufficientFunds:
    "The wallet does not hold enough at this mint, fees included.",
  AmountConsumedByFee: "The mint's fee would take the whole amount.",
  MintUnreachable: MINT_DOWN,
  CounterLockTimeout: MINT_DOWN,
  MintRejected: MINT_REFUSED,
  LockingUnsupported: MINT_REFUSED,
};
const lnSimple = {
  invoiceExpired: "The invoice has expired; ask for a new one.",
  quoteExpired: "The mint's quote expired; review the payment again.",
  mintUnreachable: "The mint is not responding; nothing was paid.",
};
export const copy = {
  loading: "Opening the account…",
  back: "Back",
  openFailed: {
    otherTab: [
      "Operator console is open in another tab",
      "Close the other operator console tabs and reload.",
    ],
    storageUnavailable: [
      "Device storage is unavailable",
      "This browser cannot save app data on this device (typical for private browsing). Open the operator console in a normal window.",
    ],
    other: [
      "Could not open the operator console",
      "Local storage could not be opened. Close the other operator console tabs and try again.",
    ],
  },
  reload: "Reload",
  direction: { send: "Send from Linky", receive: "Receive to Linky" },
  status: {
    requested: "Waiting for you",
    accepted: "Accepted",
    denied: "Denied",
    fundsSeen: "Deposit seen",
    fundsReceived: "Funds received",
    completed: "Completed",
    cancelled: "Cancelled",
    refunded: "Refunded",
    closedCompleted: "Completed by hand",
    closedCancelled: "Cancelled by hand",
  },
  failure: (f: TransferActionFailure): string =>
    f.reason === "txShort"
      ? `The transaction pays the address only ${f.paid} sat.`
      : f.reason === "sendFailed"
        ? `The Cashu could not be sent (${f.detail}).`
        : f.reason === "takeBackFailed"
          ? f.outcome === "mintUnreachable"
            ? MINT_DOWN
            : "The Cashu could not be taken back; try again."
          : (failText[f.reason] ?? ""),
  cashuFailed: (f: CashuSendFailure): string =>
    f.reason === "nameNotFound"
      ? "Linky has no account of that name."
      : f.reason === "lookupFailed"
        ? "The Linky name could not be looked up; try again."
        : f.reason === "sendFailed"
          ? sendErr[f.error]
          : "The message could not be queued; the Cashu is back in the wallet.",
  paymentFailed: (f: LightningFailure): string => {
    const r = f.reason;
    if (r === "lnurlFailed")
      return `The Lightning address gave no invoice (${f.detail}).`;
    if (r === "insufficientFunds")
      return `The wallet holds ${f.available} sat at this mint; the payment needs up to ${f.needed} sat.`;
    if (r === "mintRejected")
      return `The mint refused it (${f.detail}); nothing was paid.`;
    if (r === "paymentFailed")
      return f.detail
        ? `The payment failed (${f.detail}); the Cashu stayed in the wallet.`
        : "The payment failed; the Cashu stayed in the wallet.";
    return lnSimple[r];
  },
} as const;
