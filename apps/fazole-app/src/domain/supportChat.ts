import { startOfDaySec } from "./history";
import type { Withdrawal } from "./records";

/** `pending` until a relay took the merchant's message; `failed` when the outbox gave it up. */
export type SupportMessageStatus = "pending" | "sent" | "failed";

/** A NUT-18 payment request support sent, asking the merchant to pay it. */
export interface SupportRequest {
  /** The request's `i`, which its payment repeats; `null` when it carries none. */
  readonly requestId: string | null;
  /** `null` when the request leaves the amount to the payer. */
  readonly amountSats: number | null;
  readonly description: string | null;
  /** Whether Fazole can pay it: a fixed sat amount, an id, sent back to support over Nostr. */
  readonly payable: boolean;
}

/** The NUT-18 payment the merchant sent for a request. */
export interface SupportPayment {
  readonly requestId: string | null;
  /** The proofs' face value, the recipient's redemption fee included. */
  readonly sats: number;
}

/** One message of the chat with Fazole support. */
export interface SupportMessage {
  readonly id: string;
  /** `in` from support, `out` from the merchant. */
  readonly direction: "in" | "out";
  readonly text: string;
  readonly createdAtSec: number;
  readonly status: SupportMessageStatus;
  /** Set when the text is a payment request from support. */
  readonly request: SupportRequest | null;
  /** Set when the text is the merchant's payment of a request. */
  readonly payment: SupportPayment | null;
}

export type SupportRequestStatus = "requested" | "pending" | "paid";

/**
 * Where a request stands: paid once the merchant's payment naming its id is
 * in the chat or its withdrawal finished, pending while that withdrawal runs.
 */
export const supportRequestStatus = (
  requestId: string,
  messages: readonly SupportMessage[],
  withdrawals: readonly Withdrawal[],
): SupportRequestStatus => {
  const paying = withdrawals.filter(
    (withdrawal) => withdrawal.requestId === requestId,
  );
  if (
    paying.some((withdrawal) => withdrawal.status === "done") ||
    messages.some(
      (message) =>
        message.direction === "out" && message.payment?.requestId === requestId,
    )
  )
    return "paid";
  return paying.some((withdrawal) => withdrawal.status === "pending")
    ? "pending"
    : "requested";
};

export interface SupportChat {
  /** Oldest first. */
  readonly messages: readonly SupportMessage[];
  /** Whether support wrote something the merchant has not opened the chat for. */
  readonly unread: boolean;
}

export interface SupportChatDay {
  /** Local midnight that starts the day, in seconds. */
  readonly startSec: number;
  readonly messages: readonly SupportMessage[];
}

/** Splits messages, oldest first, by the local day they were written on. */
export const supportChatDays = (
  messages: readonly SupportMessage[],
): SupportChatDay[] =>
  messages.reduce<SupportChatDay[]>((days, message) => {
    const startSec = startOfDaySec(message.createdAtSec);
    const last = days.at(-1);
    return last?.startSec === startSec
      ? [
          ...days.slice(0, -1),
          { startSec, messages: [...last.messages, message] },
        ]
      : [...days, { startSec, messages: [message] }];
  }, []);
