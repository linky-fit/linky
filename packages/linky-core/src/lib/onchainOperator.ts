import {
  decodeNpub,
  type AppMessageReceived,
  type Pubkey,
} from "@linky-fit/linkstr";
import {
  onchainTransferChannel,
  type OnchainTransferUpdate,
} from "@linky-fit/onchain-transfer";
import { Option } from "effect";
import { normalizeNpubIdentifier } from "../utils/nostrNpub";
import { paymentRequestIdOfPayment } from "./paymentRequestMessage";

export interface OnchainOperator {
  readonly npub: string;
  readonly pubkey: Pubkey;
}

export const parseOnchainOperator = (
  value: string | undefined,
): OnchainOperator | null => {
  const npub = normalizeNpubIdentifier(value ?? "");
  const pubkey = npub ? decodeNpub(npub) : null;
  return npub && pubkey ? { npub, pubkey } : null;
};

export const operatorTransferUpdate = (
  event: AppMessageReceived,
  operator: Pubkey | null,
): OnchainTransferUpdate | null => {
  if (operator === null || event.from !== operator) return null;
  const msg = onchainTransferChannel.decode(event);
  return Option.isSome(msg) && msg.value.type === "update" ? msg.value : null;
};

export const isOnchainTransferPaymentContent = (content: string): boolean =>
  paymentRequestIdOfPayment(content) !== null;
