import type { OnchainTransferId } from "@linky-fit/domain";
import * as LSH from "@linky-fit/linkshu";
import * as LS from "@linky-fit/linkstr";
import * as OT from "@linky-fit/onchain-transfer";
import { Duration, Effect, Result, Schedule, Schema, Struct } from "effect";
const fdt = (o: Intl.DateTimeFormatOptions, l = "en-GB") =>
  new Intl.DateTimeFormat(l, o);
const numF = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });
const dtF = fdt({ dateStyle: "medium", timeStyle: "short" });
export const formatNumber = (v: number) => numF.format(v).replace(/,/gu, " ");
export const formatSats = (s: number) => `${formatNumber(s)} sat`;
export const formatDateTime = (sec: number) => dtF.format(sec * 1000);
export const shortNpub = (pk: LS.Pubkey) => {
  const n = LS.encodeNpub(pk);
  return `${n.slice(0, 10)}…${n.slice(-4)}`;
};
export const LINKY_NAME_DOMAIN = "linky.fit";
export const MAX_WATCHERS = 10;
export const DEFAULT_OPERATOR_NAME = "Linky support";
export const closedByHandOutcomes = ["completed", "cancelled"] as const;
export type ClosedByHand = (typeof closedByHandOutcomes)[number];
export type TransferOutcome =
  | "completed"
  | "open"
  | "refunded"
  | "cancelled"
  | "denied";
export type TransferWait =
  | "review"
  | "userCashu"
  | "userOnchain"
  | "operatorCashu"
  | "operatorOnchain";
export interface OperatorTransfer {
  id: OnchainTransferId;
  createdAtSec: number;
  user: LS.Pubkey;
  direction: OT.OnchainTransferDirection;
  amount: number;
  feeBasisPoints: number;
  payoutAddress: string | null;
  refund: OT.OnchainTransferRefund | null;
  userPaymentRequest: string | null;
  operatorPaymentRequest: string | null;
  depositAddress: string | null;
  addressIndex: number | null;
  ecashSendId: LSH.OperationId | null;
  update: OT.OnchainTransferUpdate | null;
  userCancelledAtSec: number | null;
  closedByHand: ClosedByHand | null;
  isTest: boolean;
}
type Tx = OperatorTransfer;
type Etx = OT.EsploraTransaction;
type Upd = OT.OnchainTransferUpdate;
type Net = OT.BitcoinNetwork;
type EspTx = Pick<OT.EsploraClient, "addressTransactions">;
export type UpdateChanges = Partial<
  Omit<Upd, "v" | "type" | "transferId" | "revision" | "status">
>;
export const transferStatus = (t: Tx) => t.update?.status ?? null;
const FIN = new Set(["completed", "refunded", "cancelled", "denied"]);
const isFin = (s: string | null): s is Exclude<TransferOutcome, "open"> =>
  s !== null && FIN.has(s);
export const transferOutcome = (t: Tx): TransferOutcome => {
  if (t.closedByHand) return t.closedByHand;
  const s = transferStatus(t);
  return isFin(s) ? s : "open";
};
const isOpen = (t: Tx) => transferOutcome(t) === "open";
export const transferTerms = (t: Tx) => {
  const u = t.update;
  const fee = u ? u.fee : OT.serviceFee(t.amount, t.feeBasisPoints);
  const sendAmount = u
    ? u.sendAmount
    : OT.amountWithServiceFee(t.amount, t.feeBasisPoints);
  return { amount: sendAmount - fee, fee, sendAmount };
};
export const isAnyAmountReceive = (t: Tx) =>
  t.direction === "receive" &&
  t.userPaymentRequest !== null &&
  LSH.decodePaymentRequest(t.userPaymentRequest)?.amount === null;
const depArrived = (t: Tx) =>
  t.update?.txid !== undefined || (t.update?.receivedAmount ?? 0) > 0;
export const isAmountUnknown = (t: Tx) =>
  isAnyAmountReceive(t) && !depArrived(t);
export const sortTransfers = (ts: readonly Tx[]) => {
  const desc = (a: Tx, b: Tx) => b.createdAtSec - a.createdAtSec;
  const real = ts.filter((t) => !t.isTest);
  const by = (fn: (t: Tx) => boolean, dir = 1) =>
    real.filter(fn).sort((a, b) => dir * desc(a, b));
  return {
    open: by(isOpen, -1),
    closed: by((t) => !isOpen(t) && transferOutcome(t) !== "cancelled"),
    cancelled: by((t) => transferOutcome(t) === "cancelled"),
    tests: ts.filter((t) => t.isTest).sort(desc),
  };
};
export const transferWait = (t: Tx): TransferWait | null => {
  if (!isOpen(t)) return null;
  const s = transferStatus(t);
  if (!s) return "review";
  const c = t.userCancelledAtSec !== null;
  if (t.direction === "send")
    return s === "fundsReceived"
      ? c
        ? "operatorCashu"
        : "operatorOnchain"
      : "userCashu";
  if (s === "fundsReceived") return c ? "operatorOnchain" : "operatorCashu";
  return s === "fundsSeen" && c ? "operatorOnchain" : "userOnchain";
};
export const reservedDepositAddresses = (
  ts: readonly Tx[],
  user: LS.Pubkey,
) => {
  const map = new Map<string, Tx[]>();
  for (const t of ts)
    if (t.direction === "receive" && t.depositAddress)
      map.set(t.depositAddress, [...(map.get(t.depositAddress) ?? []), t]);
  return [...map.entries()]
    .flatMap(([address, held]) => {
      const n = held.reduce((a, b) =>
        b.createdAtSec > a.createdAtSec ? b : a,
      );
      const i = n.addressIndex;
      return n.user === user &&
        i !== null &&
        !isOpen(n) &&
        !held.some(depArrived)
        ? [{ address, addressIndex: i, transfer: n }]
        : [];
    })
    .sort((a, b) => b.transfer.createdAtSec - a.transfer.createdAtSec);
};
const normMint = (m: string) => m.trim().replace(/\/+$/u, "").toLowerCase();
export const isTransferEcash = (
  e: { mint: string | null; unit: string | null },
  m: string,
) => e.mint !== null && normMint(e.mint) === normMint(m) && e.unit === "sat";
const feeTerms = (p: EditedProfile) => ({
  feeBasisPoints: Math.max(p.sendFeeBasisPoints, p.receiveFeeBasisPoints),
  sendFeeBasisPoints: p.sendFeeBasisPoints,
  receiveFeeBasisPoints: p.receiveFeeBasisPoints,
});
type Req = Omit<OT.OnchainTransferRequest, "v" | "type">;
export const requestDenyReason = (
  req: Req,
  p: OperatorProfile | null,
  net: Net,
  mintUrl: string,
): string | null => {
  if (!p) return "The operator does not take transfers yet.";
  if (p.paused) return "Transfers are paused.";
  const amt = req.amount ?? null;
  if (!OT.isOfferedAmount(p, req.direction, amt)) {
    if (amt === null) return "Receives of any amount are not offered.";
    return req.direction === "send"
      ? `${amt} sat is not one of the offered amounts.`
      : `The most you can receive is ${p.maxReceiveAmount} sat.`;
  }
  const fees = feeTerms(p);
  if (!OT.isCurrentServiceFee(fees, req.direction, req.feeBasisPoints)) {
    const pct = OT.serviceFeeBasisPoints(fees, req.direction) / 100;
    return `The fee is now ${pct} %; request the transfer again.`;
  }
  if (req.payoutAddress && !OT.isValidBitcoinAddress(req.payoutAddress, net))
    return `The payout address is not a ${net} address.`;
  const ra = req.refund?.to === "address" ? req.refund.address : null;
  if (ra && !OT.isValidBitcoinAddress(ra, net))
    return `The refund address is not a ${net} address.`;
  if (req.paymentRequest === undefined) return null;
  const d = LSH.decodePaymentRequest(req.paymentRequest);
  if (!d) return "The payment request does not decode.";
  if (String(d.id) !== req.transferId)
    return "The payment request does not name this transfer.";
  if ((d.unit ?? "sat") !== "sat")
    return "The payment request must ask for sats.";
  if (amt === null) {
    if (d.amount !== null)
      return "The payment request must leave the amount open.";
  } else if (d.amount !== amt)
    return `The payment request must ask for ${amt} sat.`;
  if (!d.mints.some((m) => normMint(m) === normMint(mintUrl)))
    return `The payment request must be payable at ${mintUrl}.`;
  if (!d.transports.some((t) => t.type === "nostr"))
    return "The payment request has no Nostr transport.";
  return d.lock !== null
    ? "The payment request must not lock the Cashu."
    : null;
};
export const transferConcern = (
  t: Tx,
  p: OperatorProfile | null,
  net: Net,
  mint: string,
) => {
  if (t.direction !== "send" || !transferStatus(t)) return null;
  const pa = t.payoutAddress ? { payoutAddress: t.payoutAddress } : {};
  const q: Req = {
    transferId: t.id,
    direction: "send",
    amount: t.amount,
    feeBasisPoints: t.feeBasisPoints,
    ...pa,
  };
  return requestDenyReason(q, p, net, mint);
};
export const nextAddressIndex = (
  ts: readonly { addressIndex: number | null }[],
) =>
  ts.reduce(
    (n, t) => (t.addressIndex === null ? n : Math.max(n, t.addressIndex + 1)),
    0,
  );
export const firstUnusedAddressIndex = (
  from: number,
  at: (i: number) => string,
  esp: EspTx,
) =>
  Effect.gen(function* () {
    for (let i = from; i < from + 1_000; i += 1)
      if ((yield* esp.addressTransactions(at(i))).length === 0) return i;
    return null;
  });
export const depositAddressIndexFor = (
  user: LS.Pubkey,
  ts: readonly Tx[],
  at: (i: number) => string,
  esp: EspTx,
) =>
  Effect.gen(function* () {
    const r = reservedDepositAddresses(ts, user).find(
      (x) => at(x.addressIndex) === x.address,
    );
    if (r && (yield* esp.addressTransactions(r.address)).length === 0)
      return r.addressIndex;
    return yield* firstUnusedAddressIndex(nextAddressIndex(ts), at, esp);
  });
export const nextUpdate = (
  t: Tx,
  status: OT.OperatorTransferStatus,
  ch: UpdateChanges = {},
): Upd | null => {
  if (t.closedByHand !== null || !OT.canOperatorMove(transferStatus(t), status))
    return null;
  const pr = t.operatorPaymentRequest;
  const { fee, sendAmount } = transferTerms(t);
  return {
    ...(t.update ? Struct.omit(t.update, ["reason"]) : {}),
    ...(pr ? { paymentRequest: pr } : {}),
    fee,
    sendAmount,
    ...ch,
    v: 1,
    type: "update",
    transferId: t.id,
    revision: (t.update?.revision ?? 0) + 1,
    status,
  };
};
export const depositProgress = (
  t: Tx,
  dep: OT.DepositStatus,
  lim: { minReceiveAmount: number; maxReceiveAmount: number } | null = null,
) => {
  const [cur, [txid], anyAmt] = [
    transferStatus(t),
    dep.txids,
    isAnyAmountReceive(t),
  ];
  const okCur = cur === "accepted" || cur === "fundsSeen";
  if (
    t.direction !== "receive" ||
    !okCur ||
    !txid ||
    !dep.receivedSat ||
    (anyAmt && !lim)
  )
    return null;
  const [sat, bps] = [dep.receivedSat, t.feeBasisPoints];
  const terms =
    anyAmt && lim
      ? OT.depositTerms({ received: sat, feeBasisPoints: bps, ...lim })
      : null;
  const need =
    anyAmt && lim
      ? OT.amountWithServiceFee(lim.minReceiveAmount, bps)
      : transferTerms(t).sendAmount;
  const confs = Math.min(dep.confirmations, OT.REQUIRED_CONFIRMATIONS);
  const status =
    confs === OT.REQUIRED_CONFIRMATIONS && sat >= need
      ? ("fundsReceived" as const)
      : ("fundsSeen" as const);
  const u = t.update;
  const same =
    cur === "fundsSeen" &&
    status === "fundsSeen" &&
    u?.txid === txid &&
    u.confirmations === confs &&
    u.receivedAmount === sat &&
    (!terms || (u.fee === terms.fee && u.sendAmount === terms.sendAmount));
  if (same) return null;
  const ex = terms ? { fee: terms.fee, sendAmount: terms.sendAmount } : {};
  return { status, txid, confirmations: confs, receivedAmount: sat, ...ex };
};
export const receivedMismatch = (t: Tx) => {
  const rec = t.update?.receivedAmount;
  if (rec === undefined || !isOpen(t)) return null;
  const { sendAmount } = transferTerms(t);
  return rec < sendAmount ? "short" : rec > sendAmount ? "extra" : "exact";
};
export const ecashRefundAmount = (t: Tx) =>
  t.update?.receivedAmount ?? transferTerms(t).sendAmount;
export const refundPaid = (
  t: Pick<Tx, "refund" | "depositAddress">,
  rTx: Etx,
  depTxs: readonly Etx[],
) => {
  if (t.refund?.to === "address") return OT.paysAddress(rTx, t.refund.address);
  if (!t.depositAddress) return 0;
  const addr = t.depositAddress;
  const senders = new Set<string>();
  for (const tx of depTxs)
    if (OT.paysAddress(tx, addr) > 0)
      for (const v of tx.vin ?? [])
        if (v.prevout?.scriptpubkey_address)
          senders.add(v.prevout.scriptpubkey_address);
  return [...senders].reduce((sum, s) => sum + OT.paysAddress(rTx, s), 0);
};
export const isTxidOfAnotherTransfer = (
  ts: readonly Tx[],
  id: Tx["id"],
  txid: string,
) =>
  ts.some(
    (t) =>
      t.id !== id && (t.update?.txid === txid || t.update?.refundTxid === txid),
  );
export const sharedDepositAddresses = (ts: readonly Tx[]) => {
  const [seen, shared] = [new Set<string>(), new Set<string>()];
  for (const t of ts)
    if (t.depositAddress && isOpen(t))
      (seen.has(t.depositAddress) ? shared : seen).add(t.depositAddress);
  return shared;
};
export type WatcherAlert =
  | { _tag: "requested" | "payoutDue" | "cancelledAfterFunds"; transfer: Tx }
  | { _tag: "ecashDue"; transfer: Tx; receivedAmount: number }
  | { _tag: "message"; from: LS.Pubkey; text: string };
export const watcherAlertText = (a: WatcherAlert, npub: string): string => {
  if (a._tag === "message") {
    const s = a.text.trim();
    return `${npub} wrote: "${s.length > 200 ? `${s.slice(0, 200)}…` : s}"`;
  }
  const t = a.transfer;
  const lbl = isAmountUnknown(t)
    ? `${t.direction} onchain`
    : `${t.direction} ${formatSats(transferTerms(t).amount)} onchain`;
  if (a._tag === "ecashDue") {
    const due = transferTerms(t).sendAmount;
    return a.receivedAmount < due
      ? `${npub} deposited ${formatSats(a.receivedAmount)} to ${lbl}, less than the ${formatSats(due)} due. Settle it in the chat.`
      : `${npub} deposited to ${lbl}. Send them the Cashu.`;
  }
  if (a._tag === "requested") return `${npub} wants to ${lbl}`;
  if (a._tag === "payoutDue")
    return `${npub} paid to ${lbl}. Pay their address.`;
  return `${npub} no longer wants to ${lbl}, but the funds moved. Settle it in the chat.`;
};
export type ChatMessageStatus = "pending" | "sent" | "failed";
export const messageContent = (text: string) => {
  const p = LSH.decodePaymentRequestPayload(text);
  const tok = p ? null : LSH.extractTokenText(text);
  const d = p ?? (tok ? LSH.parseTokenText(tok) : null);
  if (!d) return { _tag: "text" as const, text };
  const { amount, mint, unit } = d;
  return {
    _tag: "ecash" as const,
    amount,
    mint,
    unit,
    requestId: p ? p.requestId : null,
  };
};
export const lastActivitySec = (
  c: { messages: readonly { createdAtSec: number }[] },
  ts: readonly { createdAtSec: number }[],
) =>
  Math.max(
    c.messages.at(-1)?.createdAtSec ?? 0,
    ...ts.map((t) => t.createdAtSec),
  );
export type Period = "allTime" | "thisMonth" | "last30Days";
const sumFlow = (list: readonly Tx[]) => {
  let [amount, sent, fees] = [0, 0, 0];
  for (const t of list) {
    const x = transferTerms(t);
    [amount, sent, fees] = [
      amount + x.amount,
      sent + x.sendAmount,
      fees + x.fee,
    ];
  }
  return { count: list.length, amount, sent, fees };
};
const byDir = (list: readonly Tx[]) => ({
  receive: sumFlow(list.filter((t) => t.direction === "receive")),
  send: sumFlow(list.filter((t) => t.direction === "send")),
});
const monthKeyIn = (timeZone: string) => {
  const f = fdt({ timeZone, year: "numeric", month: "2-digit" }, "sv");
  return (sec: number) => f.format(sec * 1000);
};
export const inPeriod = (period: Period, nowSec: number, tz: string) => {
  if (period === "allTime") return () => true;
  if (period === "last30Days") return (sec: number) => sec > nowSec - 2_592_000;
  const m = monthKeyIn(tz);
  const cur = m(nowSec);
  return (sec: number) => m(sec) === cur;
};
export const transferAnalytics = (
  ts: readonly Tx[],
  inc: (sec: number) => boolean,
) => {
  const inRange = ts.filter((t) => !t.isTest && inc(t.createdAtSec));
  const done = inRange.filter((t) => transferOutcome(t) === "completed");
  const outcomes = {
    completed: 0,
    open: 0,
    refunded: 0,
    cancelled: 0,
    denied: 0,
  };
  for (const t of inRange) outcomes[transferOutcome(t)] += 1;
  return { completed: sumFlow(done), byDirection: byDir(done), outcomes };
};
export const monthlyAnalytics = (ts: readonly Tx[], tz: string) => {
  const monthOf = monthKeyIn(tz);
  const g = new Map<string, Tx[]>();
  for (const t of ts) {
    if (t.isTest || transferOutcome(t) !== "completed") continue;
    const m = monthOf(t.createdAtSec);
    g.set(m, [...(g.get(m) ?? []), t]);
  }
  return [...g.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([month, list]) => ({ month, byDirection: byDir(list) }));
};
const NAME_RE = /^[a-z0-9._-]+$/iu;
export type LightningTarget =
  | {
      kind: "invoice";
      invoice: LSH.Bolt11Invoice;
      amountSats: number;
      expiresAtSec: number;
    }
  | { kind: "address"; target: string };
const lnTarget = (v: string): LightningTarget | null => {
  if (/^ln(bc|tb|bcrt)/iu.test(v)) {
    const i = LSH.getPayableLightningInvoice(v.toLowerCase());
    return i
      ? {
          kind: "invoice",
          invoice: LSH.Bolt11Invoice.make(i.invoice),
          amountSats: i.amountSat,
          expiresAtSec: i.expiresAtSec,
        }
      : null;
  }
  return v && LSH.isLnurlPayTarget(v) ? { kind: "address", target: v } : null;
};
export const parseSendTarget = (text: string) => {
  const s = text.trim().replace(/^nostr:/iu, "");
  const pubkey = LS.decodeNpub(s);
  if (pubkey) return { kind: "npub" as const, pubkey };
  const [loc, dom, ...rest] = s.split("@");
  if (
    !rest.length &&
    loc &&
    NAME_RE.test(loc) &&
    dom?.toLowerCase() === LINKY_NAME_DOMAIN
  )
    return { kind: "linkyName" as const, name: loc.toLowerCase() };
  const u = LSH.parseBip321Uri(s);
  const leg = u ? (u.lightning ?? u.lnurl ?? u.lnAddress) : s;
  const target = leg ? lnTarget(LSH.stripLightningPrefix(leg)) : null;
  if (target) return { kind: "lightning" as const, target };
  return NAME_RE.test(s)
    ? { kind: "linkyName" as const, name: s.toLowerCase() }
    : null;
};
export const parseSats = (text: string) => {
  const d = text.replace(/[\s_]/gu, "");
  return /^[1-9]\d*$/u.test(d) && Number.isSafeInteger(Number(d))
    ? Number(d)
    : null;
};
export const fundedMints = (
  bal: LSH.WalletBalances | null,
  mintUrl: string,
) => {
  const pref = LSH.parseMintUrl(mintUrl);
  const rank = (m: LSH.MintUrl) => Number(LSH.parseMintUrl(m) === pref);
  return (bal?.perMint ?? [])
    .filter((e) => e.amount > 0)
    .map((e) => ({ mint: e.mint, sats: Number(e.amount) }))
    .sort((a, b) => rank(b.mint) - rank(a.mint) || b.sats - a.sats);
};
export type MintFunds = ReturnType<typeof fundedMints>[number];
export const scanOnchainWallet = (
  at: (ch: 0 | 1, i: number) => string,
  receiveFrom: number,
  esp: Pick<OT.EsploraClient, "addressStats">,
) =>
  Effect.gen(function* () {
    let sat = 0;
    const retry = {
      schedule: Schedule.exponential(Duration.seconds(1)),
      times: 5,
      while: (e: OT.EsploraError) => e.status === 429,
    };
    for (const ch of [0, 1] as const) {
      let [next, end] = [0, (ch === 0 ? receiveFrom : 0) + 20];
      while (next < end) {
        const idxs = Array.from({ length: end - next }, (_, k) => next + k);
        next = end;
        // mempool.space rate-limits more than 2 concurrent lookups.
        const one = (i: number) =>
          esp.addressStats(at(ch, i)).pipe(
            Effect.retry(retry),
            Effect.map((s) => ({ i, s })),
            Effect.orElseSucceed(() => ({ i, s: null })),
          );
        for (const { i, s } of yield* Effect.forEach(idxs, one, {
          concurrency: 2,
        })) {
          if (!s) continue;
          sat += s.chain_stats.funded_txo_sum - s.chain_stats.spent_txo_sum;
          if (s.chain_stats.tx_count + s.mempool_stats.tx_count > 0)
            end = Math.max(end, i + 21);
        }
      }
    }
    return sat;
  });
export interface OperatorProfile {
  name: string;
  xpub: string;
  sendFeeBasisPoints: number;
  receiveFeeBasisPoints: number;
  paused: boolean;
  description: string;
  amounts: readonly [number, ...number[]];
  maxReceiveAmount: number;
  minReceiveAmount: number;
  minClientVersion: string | null;
  watchers: readonly LS.Pubkey[];
  picture: string | null;
}
export type EditedProfile = Omit<OperatorProfile, "picture">;
const parseFee = (t: string) => {
  const m = /^(\d{1,3})(?:[.,](\d{1,2}))?$/u.exec(t.trim());
  if (!m) return null;
  const bps = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return bps <= 10_000 ? bps : null;
};
const parseAmts = (t: string): readonly [number, ...number[]] | null => {
  const xs = t
    .split(/[,;\n]/u)
    .filter((p) => p.trim())
    .map(parseSats);
  if (!xs.every((n): n is number => n !== null)) return null;
  const [first, ...rest] = [...new Set(xs)].sort((a, b) => a - b);
  return first === undefined ? null : [first, ...rest];
};
const parseWatchers = (t: string): LS.Pubkey[] | null => {
  const u = [
    ...new Set(
      t
        .split(/[\s,;]+/u)
        .filter(Boolean)
        .map(LS.decodeNpub),
    ),
  ];
  return u.some((p) => !p) || u.length > MAX_WATCHERS
    ? null
    : u.filter((p): p is LS.Pubkey => p !== null);
};
export const profileForm = (p: EditedProfile | null) => ({
  name: p?.name ?? DEFAULT_OPERATOR_NAME,
  xpub: p?.xpub ?? "",
  sendFeePercent: String((p?.sendFeeBasisPoints ?? 100) / 100),
  receiveFeePercent: String((p?.receiveFeeBasisPoints ?? 100) / 100),
  paused: p?.paused ?? false,
  description: p?.description ?? "",
  amounts: (p?.amounts ?? OT.DEFAULT_TRANSFER_AMOUNTS).join(", "),
  maxReceiveAmount: String(
    p?.maxReceiveAmount ?? OT.DEFAULT_MAX_RECEIVE_AMOUNT,
  ),
  minReceiveAmount: String(
    p?.minReceiveAmount ?? OT.DEFAULT_MIN_RECEIVE_AMOUNT,
  ),
  minClientVersion: p?.minClientVersion ?? "",
  watchers: (p?.watchers ?? []).map(LS.encodeNpub).join("\n"),
});
export type ProfileForm = ReturnType<typeof profileForm>;
export type ProfileFormErrors = Partial<
  Record<Exclude<keyof ProfileForm, "paused">, "invalid">
>;
export const parseProfileForm = (
  f: ProfileForm,
  net: Net,
): Result.Result<EditedProfile, ProfileFormErrors> => {
  const e: ProfileFormErrors = {};
  const bad = <K extends keyof ProfileFormErrors>(k: K) => (
    (e[k] = "invalid"),
    null
  );
  const [name, description] = [f.name.trim(), f.description.trim()];
  if (!name || name.length > 100) bad("name");
  if (description.length > 1000) bad("description");
  const xpub = OT.parseDepositXpub(f.xpub, net) ?? bad("xpub");
  const sf = parseFee(f.sendFeePercent) ?? bad("sendFeePercent");
  const rf = parseFee(f.receiveFeePercent) ?? bad("receiveFeePercent");
  const amounts = parseAmts(f.amounts) ?? bad("amounts");
  const mx = parseSats(f.maxReceiveAmount) ?? bad("maxReceiveAmount");
  const mr0 = parseSats(f.minReceiveAmount);
  const mr =
    mr0 === null || (mx !== null && mr0 > mx) ? bad("minReceiveAmount") : mr0;
  const v = f.minClientVersion.trim();
  const vOk = !v || (Schema.is(OT.ClientVersion)(v) && v.length <= 20);
  const minClientVersion = vOk ? v || null : bad("minClientVersion");
  const watchers = parseWatchers(f.watchers) ?? bad("watchers");
  if (
    !xpub ||
    sf === null ||
    rf === null ||
    !amounts ||
    mx === null ||
    mr === null ||
    !watchers ||
    Object.keys(e).length
  )
    return Result.fail(e);
  return Result.succeed({
    name,
    xpub,
    sendFeeBasisPoints: sf,
    receiveFeeBasisPoints: rf,
    paused: f.paused,
    description,
    amounts,
    maxReceiveAmount: mx,
    minReceiveAmount: mr,
    minClientVersion,
    watchers,
  });
};
export const onchainConfigOf = (
  p: EditedProfile,
  c: { mintUrl: string; network: Net; explorerUrl: string },
): OT.OnchainConfig => ({
  v: 1,
  ...feeTerms(p),
  ...Struct.pick(p, [
    "paused",
    "description",
    "amounts",
    "maxReceiveAmount",
    "minReceiveAmount",
  ]),
  ...c,
  ...(p.minClientVersion ? { minClientVersion: p.minClientVersion } : {}),
});
