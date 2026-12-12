import {
  parseBip321Uri,
  PaymentRequestId,
} from "@linky-fit/linkshu/payment-request";
import type {
  OnchainTransferId,
  OnchainTransferInsert,
  OnchainTransferRecord,
} from "@linky-fit/linksync";
import {
  encodeNprofile,
  type AppDataEvent,
  type Pubkey,
} from "@linky-fit/linkstr";
import * as OT from "@linky-fit/onchain-transfer";
import { Option, Schema } from "effect";
import {
  buildCashuPaymentRequestMessage,
  parseCashuPaymentRequestMessage,
} from "./paymentRequestMessage";
import {
  isRequestPaidInFull,
  type PaidAtSecByRequestId,
  type ReceivedSatByRequestId,
} from "./paymentRequestStatus";

export interface OnchainTransferView {
  readonly id: OnchainTransferId;
  readonly createdAtSec: number;
  readonly direction: OT.OnchainTransferDirection;
  readonly amount: number;
  readonly fee: number;
  readonly sendAmount: number;
  readonly phase: OT.OnchainTransferPhase;
  readonly update: OT.OnchainTransferUpdate | null;
  readonly payoutAddress: string | null;
  readonly depositAddress: string | null;
  readonly operatorPaymentRequest: string | null;
  readonly foundPayoutTxid: string | null;
  readonly anyAmount: boolean;
}

export interface NewOnchainTransferDraft {
  readonly direction: OT.OnchainTransferDirection;
  readonly amount: number | null;
  readonly payoutAddress: string;
}

const isDirection = Schema.is(OT.OnchainTransferDirection);
const isRequest = Schema.is(OT.OnchainTransferRequest);
const FINISHED = new Set<OT.OnchainTransferPhase>([
  "completed",
  "denied",
  "cancelled",
  "refunded",
]);
const NETWORKS: readonly OT.BitcoinNetwork[] = [
  "mainnet",
  "testnet",
  "regtest",
];

const textCol = (v: string | null): string | null =>
  v !== null && v.length > 0 && v.length <= 1000 ? v : null;
const isUserWith = (
  row: { readonly role: string | null; readonly peerPubkey: string | null },
  op: string,
) => row.role === "user" && row.peerPubkey === op;

export const hasSyncedOnchainTransferSides = (row: {
  readonly role: string | null;
  readonly peerPubkey: string | null;
}): boolean => row.role !== null && row.peerPubkey !== null;

export const onchainTransferView = (
  record: OnchainTransferRecord,
  operator: Pubkey,
  history: {
    readonly paidAtSec: PaidAtSecByRequestId;
    readonly received: ReceivedSatByRequestId;
  },
): OnchainTransferView | null => {
  const { direction } = record;
  if (!isUserWith(record, operator) || !isDirection(direction)) return null;
  const update = OT.decodeTransferUpdateColumn(record.updateJson);
  const fee =
    update?.fee ?? OT.serviceFee(record.amount, record.feeBasisPoints);
  const sendAmount =
    update?.sendAmount ??
    OT.amountWithServiceFee(record.amount, record.feeBasisPoints);
  const amount = update === null ? record.amount : sendAmount - fee;
  const userReq = record.userPaymentRequest
    ? parseCashuPaymentRequestMessage(record.userPaymentRequest)
    : null;
  return {
    id: record.id,
    createdAtSec: record.createdAtSec,
    direction,
    amount,
    fee,
    sendAmount,
    phase: OT.onchainTransferPhase({
      direction,
      update,
      userCancelledAtSec: record.cancelledAtSec,
      sentAtSec:
        record.sentAtSec ??
        history.paidAtSec.get(PaymentRequestId.make(record.id)) ??
        null,
      requestPaid:
        direction === "receive" &&
        userReq?.requestId != null &&
        isRequestPaidInFull(
          history.received,
          userReq.requestId,
          userReq.amount ?? amount,
        ),
      payoutTxid: record.payoutTxid,
    }),
    update,
    payoutAddress: record.payoutAddress,
    depositAddress: record.depositAddress,
    operatorPaymentRequest: record.operatorPaymentRequest,
    foundPayoutTxid: record.payoutTxid,
    anyAmount: direction === "receive" && userReq?.amount === null,
  };
};

export const isFinishedOnchainTransferPhase = (
  phase: OT.OnchainTransferPhase,
): boolean => FINISHED.has(phase);

export const unfinishedOnchainTransfers = (
  transfers: readonly OnchainTransferView[],
): readonly OnchainTransferView[] =>
  transfers
    .filter((t) => !FINISHED.has(t.phase))
    .sort(
      (a, b) => b.createdAtSec - a.createdAtSec || b.id.localeCompare(a.id),
    );

export const openOnchainReceive = (
  transfers: readonly OnchainTransferView[],
): OnchainTransferView | null =>
  unfinishedOnchainTransfers(transfers).find(
    (t) =>
      t.direction === "receive" &&
      t.anyAmount &&
      (t.phase === "waitingForDetails" || t.phase === "awaitingDeposit"),
  ) ?? null;

export const isOnchainSendUnpaid = (
  t: Pick<OnchainTransferView, "direction" | "phase">,
): boolean =>
  t.direction === "send" &&
  (t.phase === "waitingForDetails" || t.phase === "readyToSend");

export const newOnchainTransferProblem = (
  draft: NewOnchainTransferDraft,
  config: OT.OnchainConfig,
) => {
  if (config.paused) return "paused" as const;
  if (draft.direction === "receive")
    return OT.isOfferedAmount(config, "receive", null)
      ? null
      : ("anyAmountUnavailable" as const);
  if (
    draft.amount === null ||
    !OT.isOfferedAmount(config, "send", draft.amount)
  )
    return "amountMissing" as const;
  const addr = draft.payoutAddress.trim();
  if (!addr) return "payoutAddressMissing" as const;
  return OT.isValidBitcoinAddress(addr, config.network)
    ? null
    : ("payoutAddressInvalid" as const);
};

export const planOnchainTransfer = ({
  draft,
  config,
  id,
  nowSec,
  operator,
  userPaymentRequest,
}: {
  readonly draft: NewOnchainTransferDraft;
  readonly config: OT.OnchainConfig;
  readonly id: OnchainTransferId;
  readonly nowSec: number;
  readonly operator: Pubkey;
  readonly userPaymentRequest: string | null;
}): {
  readonly request: OT.OnchainTransferRequest;
  readonly row: OnchainTransferInsert;
} | null => {
  const send = draft.direction === "send";
  const feeBasisPoints = OT.serviceFeeBasisPoints(config, draft.direction);
  const rowAmount = send ? draft.amount : (config.minReceiveAmount ?? null);
  if (rowAmount === null) return null;
  const payoutAddress =
    OT.canonicalBitcoinAddress(draft.payoutAddress.trim(), config.network) ??
    "";
  const request: OT.OnchainTransferRequest = {
    v: 1,
    type: "request",
    transferId: id,
    direction: draft.direction,
    ...(draft.amount === null ? {} : { amount: draft.amount }),
    feeBasisPoints,
    ...(send
      ? { payoutAddress }
      : {
          refund: { to: "sender" },
          ...(userPaymentRequest === null
            ? {}
            : { paymentRequest: userPaymentRequest }),
        }),
  };
  if (
    !isRequest(request) ||
    !Number.isSafeInteger(nowSec) ||
    nowSec <= 0 ||
    !Number.isSafeInteger(rowAmount) ||
    rowAmount <= 0 ||
    !Number.isSafeInteger(feeBasisPoints) ||
    feeBasisPoints < 0
  )
    return null;
  const payout = send ? textCol(payoutAddress) : null;
  const userReq = send ? null : textCol(userPaymentRequest);
  return {
    request,
    row: {
      id,
      createdAtSec: nowSec,
      role: "user",
      peerPubkey: operator,
      direction: draft.direction,
      amount: rowAmount,
      feeBasisPoints,
      ...(payout === null ? {} : { payoutAddress: payout }),
      ...(send ? {} : { refundToSender: true }),
      ...(userReq === null ? {} : { userPaymentRequest: userReq }),
    },
  };
};

export const onchainTransferUpdatePatch = (
  row: {
    readonly role: string | null;
    readonly peerPubkey: string | null;
    readonly updateJson: string | null;
  },
  operator: Pubkey,
  update: OT.OnchainTransferUpdate,
) => {
  if (
    !isUserWith(
      { role: row.role ?? "user", peerPubkey: row.peerPubkey ?? operator },
      operator,
    )
  )
    return null;
  const current = OT.decodeTransferUpdateColumn(row.updateJson);
  if (OT.newerTransferUpdate(current, update) !== update) return null;
  const updateJson = textCol(OT.encodeTransferUpdateColumn(update));
  if (updateJson === null) return null;
  const depositAddress = textCol(update.depositAddress ?? null);
  const operatorPaymentRequest = textCol(update.paymentRequest ?? null);
  return {
    updateJson,
    ...(depositAddress === null ? {} : { depositAddress }),
    ...(operatorPaymentRequest === null ? {} : { operatorPaymentRequest }),
  };
};

export const newestOnchainConfig = (
  events: readonly AppDataEvent[],
  operator: Pubkey,
): OT.OnchainConfig | null => {
  for (const event of [...events].sort((a, b) => b.createdAt - a.createdAt)) {
    if (event.author !== operator) continue;
    const config = OT.decodeOnchainConfig(event);
    if (Option.isSome(config)) return config.value;
  }
  return null;
};

export const onchainSendPaymentRequest = (
  transfer: Pick<OnchainTransferView, "id" | "sendAmount">,
  mintUrl: string,
  operator: Pubkey,
): string =>
  buildCashuPaymentRequestMessage({
    amount: transfer.sendAmount,
    mintUrls: [mintUrl],
    recipientNprofile: encodeNprofile(operator, []),
    requestId: PaymentRequestId.make(transfer.id),
  });

export const onchainPayoutTarget = (
  text: string,
): { readonly address: string; readonly amountSat: number | null } | null => {
  const uri = parseBip321Uri(text);
  const address = uri === null ? text.trim() : uri.address;
  return address !== null &&
    NETWORKS.some((n) => OT.isValidBitcoinAddress(address, n))
    ? { address, amountSat: uri?.amountSat ?? null }
    : null;
};
