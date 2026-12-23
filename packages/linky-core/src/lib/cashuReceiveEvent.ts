import type { ReceiveReceipt } from "@linky-fit/linkshu";
import { transactionIdForOperation } from "@linky-fit/linksync";
import type { LoggedPaymentEventParams } from "../types/appTypes";
import { isUnknownContactId } from "./contactIdentity";
import { readCashuTokenMemo } from "./tokenMessageInfo";

/** What the incoming message that carried a token says about the payment. */
export interface TokenSource {
  /** Null when several contacts sent the same token. */
  readonly contactId: string | null;
  /** The memo of a NUT-18 payload, which its token text does not carry. */
  readonly note: string | null;
  readonly requestId: string | null;
}

/** The history entry of a token that landed in the wallet. */
export const cashuReceiveEvent = (
  receipt: ReceiveReceipt,
  source: TokenSource | null,
): LoggedPaymentEventParams => {
  const contactId = source?.contactId ?? null;
  const isUnknown = isUnknownContactId(contactId);
  return {
    direction: "in",
    status: "ok",
    transactionId: transactionIdForOperation(receipt.operationId),
    amount: receipt.amount,
    contactId: isUnknown ? null : contactId,
    details: {
      acceptedToken: receipt.tokenText,
      receivedProofIds: [...(receipt.proofIds ?? [])],
      ...(contactId && isUnknown ? { unknownContactId: contactId } : {}),
      ...(source?.requestId ? { requestId: source.requestId } : {}),
    },
    fee: null,
    mint: receipt.mint,
    note: readCashuTokenMemo(receipt.tokenText) ?? source?.note ?? null,
    unit: receipt.unit,
    error: null,
    method: "cashu_receive",
    phase: "receive",
  };
};
