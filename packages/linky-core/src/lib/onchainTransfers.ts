import * as PR from "@linky-fit/linkshu/payment-request";
import type * as LS from "@linky-fit/linksync";
import * as LSTR from "@linky-fit/linkstr";
import * as OT from "@linky-fit/onchain-transfer";
import { Option, Schema } from "effect";
import * as PRM from "./paymentRequestMessage";
import * as PRS from "./paymentRequestStatus";
export interface NewOnchainTransferDraft {
  readonly direction: OT.OnchainTransferDirection;
  readonly amount: number | null;
  readonly payoutAddress: string;
}
const isDir = Schema.is(OT.OnchainTransferDirection);
const isReq = Schema.is(OT.OnchainTransferRequest);
const FINISHED = new Set<OT.OnchainTransferPhase>([
  "completed",
  "denied",
  "cancelled",
  "refunded",
]);
const NETS: readonly OT.BitcoinNetwork[] = ["mainnet", "testnet", "regtest"];
const col = (v: string | null) => (v && v.length <= 1000 ? v : null);
const isUser = (
  r: { readonly role: string | null; readonly peerPubkey: string | null },
  op: string,
) => r.role === "user" && r.peerPubkey === op;
export const hasSyncedOnchainTransferSides = (r: {
  readonly role: string | null;
  readonly peerPubkey: string | null;
}) => r.role !== null && r.peerPubkey !== null;
export const onchainTransferView = (
  r: LS.OnchainTransferRecord,
  operator: LSTR.Pubkey,
  hist: {
    readonly paidAtSec: PRS.PaidAtSecByRequestId;
    readonly received: PRS.ReceivedSatByRequestId;
  },
) => {
  if (!isUser(r, operator) || !isDir(r.direction)) return null;
  const update = OT.decodeTransferUpdateColumn(r.updateJson);
  const fee = update?.fee ?? OT.serviceFee(r.amount, r.feeBasisPoints);
  const sendAmount =
    update?.sendAmount ?? OT.amountWithServiceFee(r.amount, r.feeBasisPoints);
  const amount = update === null ? r.amount : sendAmount - fee;
  const req = r.userPaymentRequest
    ? PRM.parseCashuPaymentRequestMessage(r.userPaymentRequest)
    : null;
  const phase = OT.onchainTransferPhase({
    direction: r.direction,
    update,
    userCancelledAtSec: r.cancelledAtSec,
    sentAtSec:
      r.sentAtSec ?? hist.paidAtSec.get(PR.PaymentRequestId.make(r.id)) ?? null,
    requestPaid:
      r.direction === "receive" &&
      req?.requestId != null &&
      PRS.isRequestPaidInFull(
        hist.received,
        req.requestId,
        req.amount ?? amount,
      ),
    payoutTxid: r.payoutTxid,
  });
  return {
    id: r.id,
    createdAtSec: r.createdAtSec,
    direction: r.direction,
    amount,
    fee,
    sendAmount,
    phase,
    update,
    payoutAddress: r.payoutAddress,
    depositAddress: r.depositAddress,
    operatorPaymentRequest: r.operatorPaymentRequest,
    foundPayoutTxid: r.payoutTxid,
    anyAmount: r.direction === "receive" && req?.amount === null,
  };
};
export type OnchainTransferView = NonNullable<
  ReturnType<typeof onchainTransferView>
>;
export const isFinishedOnchainTransferPhase = (p: OT.OnchainTransferPhase) =>
  FINISHED.has(p);
export const unfinishedOnchainTransfers = (
  ts: readonly OnchainTransferView[],
) =>
  ts
    .filter((t) => !FINISHED.has(t.phase))
    .sort(
      (a, b) => b.createdAtSec - a.createdAtSec || b.id.localeCompare(a.id),
    );
export const openOnchainReceive = (ts: readonly OnchainTransferView[]) =>
  unfinishedOnchainTransfers(ts).find(
    (t) =>
      t.direction === "receive" &&
      t.anyAmount &&
      (t.phase === "waitingForDetails" || t.phase === "awaitingDeposit"),
  ) ?? null;
export const isOnchainSendUnpaid = (
  t: Pick<OnchainTransferView, "direction" | "phase">,
) =>
  t.direction === "send" &&
  (t.phase === "waitingForDetails" || t.phase === "readyToSend");
export const newOnchainTransferProblem = (
  d: NewOnchainTransferDraft,
  cfg: OT.OnchainConfig,
) => {
  if (cfg.paused) return "paused" as const;
  if (d.direction === "receive")
    return OT.isOfferedAmount(cfg, "receive", null)
      ? null
      : ("anyAmountUnavailable" as const);
  if (d.amount === null || !OT.isOfferedAmount(cfg, "send", d.amount))
    return "amountMissing" as const;
  const addr = d.payoutAddress.trim();
  if (!addr) return "payoutAddressMissing" as const;
  return OT.isValidBitcoinAddress(addr, cfg.network)
    ? null
    : ("payoutAddressInvalid" as const);
};
export const planOnchainTransfer = (p: {
  readonly draft: NewOnchainTransferDraft;
  readonly config: OT.OnchainConfig;
  readonly id: LS.OnchainTransferId;
  readonly nowSec: number;
  readonly operator: LSTR.Pubkey;
  readonly userPaymentRequest: string | null;
}): {
  readonly request: OT.OnchainTransferRequest;
  readonly row: LS.OnchainTransferInsert;
} | null => {
  const { draft, config, id, nowSec, operator, userPaymentRequest } = p;
  const send = draft.direction === "send";
  const feeBps = OT.serviceFeeBasisPoints(config, draft.direction);
  const rowAmt = send ? draft.amount : (config.minReceiveAmount ?? null);
  if (rowAmt === null) return null;
  const addr =
    OT.canonicalBitcoinAddress(draft.payoutAddress.trim(), config.network) ??
    "";
  const request: OT.OnchainTransferRequest = {
    v: 1,
    type: "request",
    transferId: id,
    direction: draft.direction,
    ...(draft.amount === null ? {} : { amount: draft.amount }),
    feeBasisPoints: feeBps,
    ...(send
      ? { payoutAddress: addr }
      : {
          refund: { to: "sender" },
          ...(userPaymentRequest === null
            ? {}
            : { paymentRequest: userPaymentRequest }),
        }),
  };
  const valid =
    isReq(request) &&
    Number.isSafeInteger(nowSec) &&
    nowSec > 0 &&
    Number.isSafeInteger(rowAmt) &&
    rowAmt > 0 &&
    Number.isSafeInteger(feeBps) &&
    feeBps >= 0;
  if (!valid) return null;
  const payout = send ? col(addr) : null;
  const userReq = send ? null : col(userPaymentRequest);
  return {
    request,
    row: {
      id,
      createdAtSec: nowSec,
      role: "user",
      peerPubkey: operator,
      direction: draft.direction,
      amount: rowAmt,
      feeBasisPoints: feeBps,
      ...(payout ? { payoutAddress: payout } : {}),
      ...(send ? {} : { refundToSender: true }),
      ...(userReq ? { userPaymentRequest: userReq } : {}),
    },
  };
};
export const onchainTransferUpdatePatch = (
  row: {
    readonly role: string | null;
    readonly peerPubkey: string | null;
    readonly updateJson: string | null;
  },
  op: LSTR.Pubkey,
  u: OT.OnchainTransferUpdate,
) => {
  const eff = { role: row.role ?? "user", peerPubkey: row.peerPubkey ?? op };
  if (!isUser(eff, op)) return null;
  if (
    OT.newerTransferUpdate(OT.decodeTransferUpdateColumn(row.updateJson), u) !==
    u
  )
    return null;
  const updateJson = col(OT.encodeTransferUpdateColumn(u));
  if (!updateJson) return null;
  const depositAddress = col(u.depositAddress ?? null);
  const operatorPaymentRequest = col(u.paymentRequest ?? null);
  return {
    updateJson,
    ...(depositAddress ? { depositAddress } : {}),
    ...(operatorPaymentRequest ? { operatorPaymentRequest } : {}),
  };
};
export const newestOnchainConfig = (
  events: readonly LSTR.AppDataEvent[],
  op: LSTR.Pubkey,
): OT.OnchainConfig | null => {
  for (const e of [...events].sort((a, b) => b.createdAt - a.createdAt)) {
    if (e.author !== op) continue;
    const cfg = OT.decodeOnchainConfig(e);
    if (Option.isSome(cfg)) return cfg.value;
  }
  return null;
};
export const onchainSendPaymentRequest = (
  t: Pick<OnchainTransferView, "id" | "sendAmount">,
  mintUrl: string,
  op: LSTR.Pubkey,
): string =>
  PRM.buildCashuPaymentRequestMessage({
    amount: t.sendAmount,
    mintUrls: [mintUrl],
    recipientNprofile: LSTR.encodeNprofile(op, []),
    requestId: PR.PaymentRequestId.make(t.id),
  });
export const onchainPayoutTarget = (text: string) => {
  const uri = PR.parseBip321Uri(text);
  const address = uri === null ? text.trim() : uri.address;
  return address && NETS.some((n) => OT.isValidBitcoinAddress(address, n))
    ? { address, amountSat: uri?.amountSat ?? null }
    : null;
};
