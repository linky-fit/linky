import { OnchainTransferId } from "@linky-fit/domain";
import * as L from "@linky-fit/linkstr";
import { HDKey, type Versions } from "@scure/bip32";
import { Address, NETWORK, p2tr, TEST_NETWORK } from "@scure/btc-signer";
import { Effect, Option, Schema as S, Struct } from "effect";

// Messages and config must stay backward-compatible: add optional fields only, never rename or tighten.
const opt = S.optionalKey;
const J = S.fromJsonString;
const decOpt = S.decodeUnknownOption;
const PosInt = S.Int.check(S.isGreaterThan(0));
const NonNeg = S.Int.check(S.isGreaterThanOrEqualTo(0));
const Bps = S.Int.check(S.isBetween({ minimum: 0, maximum: 10_000 }));
const Text = (max: number) => S.String.check(S.isBetweenLength(1, max));
const TransferId = S.String.pipe(S.refine(OnchainTransferId.is));
const AddrText = Text(100);
const ReqText = Text(1000);
const Txid = S.String.check(S.isPattern(/^[0-9a-f]{64}$/));
const strip = (u: string) => u.replace(/\/+$/, "");
const APP_NS = L.AppNamespace.make("linky.onchain-transfer");
const CFG_ID = L.AppDataIdentifier.make("linky.onchain-transfer:config");
export {
  APP_NS as ONCHAIN_TRANSFER_APP_NAMESPACE,
  CFG_ID as ONCHAIN_CONFIG_IDENTIFIER,
};
export const REQUIRED_CONFIRMATIONS = 2;
export const DEFAULT_TRANSFER_AMOUNTS: readonly [number, ...number[]] = [
  100_000, 250_000, 500_000, 1_000_000,
];
export const DEFAULT_MIN_RECEIVE_AMOUNT = 100_000;
export const DEFAULT_MAX_RECEIVE_AMOUNT = 2_000_000;
export const BitcoinNetwork = S.Literals([
  "mainnet",
  "testnet",
  "signet",
  "regtest",
]);
export type BitcoinNetwork = typeof BitcoinNetwork.Type;
export const OnchainTransferDirection = S.Literals(["send", "receive"]);
export type OnchainTransferDirection = typeof OnchainTransferDirection.Type;
export const OperatorTransferStatus = S.Literals([
  "accepted",
  "denied",
  "fundsSeen",
  "fundsReceived",
  "completed",
  "cancelled",
  "refunded",
]);
export type OperatorTransferStatus = typeof OperatorTransferStatus.Type;
type Net = BitcoinNetwork;
type Dir = OnchainTransferDirection;
type OpStatus = OperatorTransferStatus;
type Terminal = "denied" | "completed" | "cancelled" | "refunded";
type AddrArgs = { xpub: string; index: number; network: Net };

const NETS: Record<Net, typeof NETWORK> = {
  mainnet: NETWORK,
  testnet: TEST_NETWORK,
  signet: TEST_NETWORK,
  regtest: { ...TEST_NETWORK, bech32: "bcrt" },
};
const vers = (n: Net): Versions =>
  n === "mainnet"
    ? { public: 0x0488b21e, private: 0x0488ade4 }
    : { public: 0x043587cf, private: 0x04358394 };
// `tr([fingerprint/86'/coin'/account']xpub…/<0;1>/*)#checksum`, e.g. Trezor Suite Taproot descriptors.
const TR_DESC =
  /^tr\((?:\[[0-9a-f]{8}\/86['h]\/(\d+)['h]\/\d+['h]\])?(\w+)(?:\/(?:<0;1>|0)\/\*)?\)(?:#\w{8})?$/iu;
const PAYABLE = new Set(["pkh", "sh", "wpkh", "wsh", "tr"]);
const BECH32 = /^(bc|tb|bcrt)1/iu;
export function parseDepositXpub(text: string, net: Net): string | null {
  const s = text.trim();
  const m = TR_DESC.exec(s);
  if (m && m[1] !== undefined && m[1] !== (net === "mainnet" ? "0" : "1"))
    return null;
  const xpub = m ? (m[2] ?? "") : s;
  try {
    const k = HDKey.fromExtendedKey(xpub, vers(net));
    return k.privateKey === null && k.depth === 3 ? xpub : null;
  } catch {
    return null;
  }
}
export function deriveAccountAddress(a: AddrArgs & { readonly chain: 0 | 1 }) {
  const pub = HDKey.fromExtendedKey(a.xpub, vers(a.network))
    .deriveChild(a.chain)
    .deriveChild(a.index).publicKey;
  const addr = pub && p2tr(pub.subarray(1), undefined, NETS[a.network]).address;
  if (!addr) throw new Error("No Taproot address");
  return addr;
}
export const deriveDepositAddress = (a: AddrArgs) =>
  deriveAccountAddress({ ...a, chain: 0 });
export function canonicalBitcoinAddress(addr: string, net: Net): string | null {
  const c = Address(NETS[net]);
  try {
    const sc = c.decode(addr);
    return sc && PAYABLE.has(sc.type) ? c.encode(sc) : null;
  } catch {
    return null;
  }
}
export const isValidBitcoinAddress = (addr: string, net: Net) =>
  canonicalBitcoinAddress(addr, net) !== null;
const sameAddr = (a: string, b: string) =>
  a === b || (BECH32.test(a) && a.toLowerCase() === b.toLowerCase());
export { sameAddr as sameBitcoinAddress };
export function bitcoinPaymentUri(addr: string, sat: number) {
  const f = String(sat % 1e8)
    .padStart(8, "0")
    .replace(/0+$/, "");
  return `bitcoin:${addr}?amount=${Math.floor(sat / 1e8)}${f ? `.${f}` : ""}`;
}
export const explorerTxUrl = (u: string, id: string) => `${strip(u)}/tx/${id}`;
export const explorerAddressUrl = (u: string, a: string) =>
  `${strip(u)}/address/${a}`;
export const esploraApiUrl = (u: string) => `${strip(u)}/api`;

const Prevout = S.Struct({ scriptpubkey_address: opt(S.String) });
export const EsploraTransaction = S.Struct({
  txid: S.String,
  vin: opt(S.Array(S.Struct({ prevout: opt(S.NullOr(Prevout)) }))),
  vout: S.Array(
    S.Struct({ scriptpubkey_address: opt(S.String), value: NonNeg }),
  ),
  status: S.Struct({
    confirmed: S.Boolean,
    block_height: opt(NonNeg),
    block_time: opt(NonNeg),
  }),
});
export type EsploraTransaction = typeof EsploraTransaction.Type;
type ETx = EsploraTransaction;
const TxoStats = S.Struct({
  funded_txo_sum: NonNeg,
  spent_txo_sum: NonNeg,
  tx_count: NonNeg,
});
export const EsploraAddressStats = S.Struct({
  chain_stats: TxoStats,
  mempool_stats: TxoStats,
});
export type EsploraAddressStats = typeof EsploraAddressStats.Type;
export class EsploraError extends S.TaggedError<EsploraError>()(
  "EsploraError",
  { url: S.String, status: opt(S.Number), message: S.String },
) {}
export type EsploraFetch = (url: string) => Promise<{
  readonly ok: boolean;
  readonly status: number;
  readonly text: () => Promise<string>;
}>;
type EEff<A> = Effect.Effect<A, EsploraError>;
export type EsploraClient = {
  readonly addressTransactions: (addr: string) => EEff<ReadonlyArray<ETx>>;
  readonly addressStats: (addr: string) => EEff<EsploraAddressStats>;
  readonly tipHeight: () => EEff<number>;
  readonly transaction: (txid: string) => EEff<ETx>;
};
const TxsJ = J(S.Array(EsploraTransaction));
const StatsJ = J(EsploraAddressStats);
const TipJ = J(NonNeg);
const TxJ = J(EsploraTransaction);
type ClientOpts = { baseUrl: string; fetch: EsploraFetch };
export function makeEsploraClient(o: ClientOpts): EsploraClient {
  const root = strip(o.baseUrl);
  const e = encodeURIComponent;
  const get = <A>(p: string, sc: S.Codec<A, string>): EEff<A> => {
    const url = root + p;
    const err = (message: string, status?: number) =>
      new EsploraError(
        status === undefined ? { url, message } : { url, message, status },
      );
    return Effect.tryPromise({
      try: () => o.fetch(url).then(async (r) => ({ r, body: await r.text() })),
      catch: (x) => err(String(x)),
    }).pipe(
      Effect.flatMap(({ r, body }) =>
        r.ok
          ? S.decodeUnknownEffect(sc)(body).pipe(
              Effect.mapError((x) => err(x.message)),
            )
          : Effect.fail(err(body.slice(0, 200), r.status)),
      ),
    );
  };
  return {
    addressTransactions: (a) => get(`/address/${e(a)}/txs`, TxsJ),
    addressStats: (a) => get(`/address/${e(a)}`, StatsJ),
    tipHeight: () => get("/blocks/tip/height", TipJ),
    transaction: (id) => get(`/tx/${e(id)}`, TxJ),
  };
}
export const paysAddress = (tx: ETx, addr: string) =>
  tx.vout.reduce(
    (s, { scriptpubkey_address: a, value }) =>
      a && sameAddr(a, addr) ? s + value : s,
    0,
  );
export type DepositStatus = {
  readonly receivedSat: number;
  readonly confirmations: number;
  readonly txids: ReadonlyArray<string>;
};
type DepIn = {
  address: string;
  transactions: readonly ETx[];
  tipHeight: number;
};
export function depositStatus(a: DepIn): DepositStatus {
  const ps = a.transactions
    .map((t) => [t, paysAddress(t, a.address)] as const)
    .filter(([, v]) => v > 0);
  const cf = ({ status: { confirmed, block_height: h } }: ETx) =>
    confirmed && h !== undefined ? Math.max(0, a.tipHeight - h + 1) : 0;
  return {
    receivedSat: ps.reduce((s, [, v]) => s + v, 0),
    confirmations: ps.length ? Math.min(...ps.map(([t]) => cf(t))) : 0,
    txids: ps.map(([t]) => t.txid),
  };
}
type PayoutIn = {
  transactions: readonly ETx[];
  payoutAddress: string;
  amount: number;
  notBeforeSec: number;
  claimedTxids: ReadonlySet<string>;
};
export const findPayout = (a: PayoutIn): string | null =>
  a.transactions
    .filter(
      (t) =>
        !a.claimedTxids.has(t.txid) &&
        (!t.status.confirmed || (t.status.block_time ?? 0) >= a.notBeforeSec) &&
        paysAddress(t, a.payoutAddress) >= a.amount,
    )
    .sort(
      (x, y) =>
        (x.status.block_time ?? Infinity) - (y.status.block_time ?? Infinity),
    )[0]?.txid ?? null;

export const serviceFee = (amt: number, bps: number) =>
  Math.ceil((amt * bps) / 1e4);
const withFee = (amt: number, bps: number) => amt + serviceFee(amt, bps);
export { withFee as amountWithServiceFee };
export function amountFromSent(sent: number, bps: number) {
  let a = Math.max(0, Math.floor((sent * 1e4) / (1e4 + bps)));
  while (withFee(a + 1, bps) <= sent) a += 1;
  while (a > 0 && withFee(a, bps) > sent) a -= 1;
  return a;
}
export type DepositTerms = {
  readonly amount: number;
  readonly fee: number;
  readonly sendAmount: number;
};
type TermsIn = {
  readonly received: number;
  readonly feeBasisPoints: number;
  readonly minReceiveAmount: number;
  readonly maxReceiveAmount: number;
};
export function depositTerms(a: TermsIn): DepositTerms | null {
  const { received: r, feeBasisPoints: bps, maxReceiveAmount: max } = a;
  if (r < withFee(a.minReceiveAmount, bps)) return null;
  const u = amountFromSent(r, bps);
  if (u < max) return { amount: u, fee: r - u, sendAmount: r };
  const fee = serviceFee(max, bps);
  return { amount: max, fee, sendAmount: max + fee };
}
export const ClientVersion = S.String.check(S.isPattern(/^\d+\.\d+\.\d+$/u));
export const OnchainConfig = S.Struct({
  v: S.Literal(1),
  feeBasisPoints: Bps,
  sendFeeBasisPoints: opt(Bps),
  receiveFeeBasisPoints: opt(Bps),
  paused: S.Boolean,
  description: S.String.check(S.isMaxLength(1000)),
  amounts: S.NonEmptyArray(PosInt),
  maxReceiveAmount: PosInt,
  minReceiveAmount: opt(PosInt),
  mintUrl: ReqText,
  network: BitcoinNetwork,
  explorerUrl: ReqText,
  minClientVersion: opt(ClientVersion),
});
export type OnchainConfig = typeof OnchainConfig.Type;
type Cfg = OnchainConfig;
const ConfigJ = J(OnchainConfig);
type FeeTerms = Pick<
  Cfg,
  "feeBasisPoints" | "sendFeeBasisPoints" | "receiveFeeBasisPoints"
>;
type OfferTerms = Pick<
  Cfg,
  "amounts" | "maxReceiveAmount" | "minReceiveAmount"
>;
export function isOfferedAmount(t: OfferTerms, dir: Dir, amt: number | null) {
  if (dir === "send") return amt !== null && t.amounts.includes(amt);
  if (amt === null) return t.minReceiveAmount !== undefined;
  return Number.isSafeInteger(amt) && amt > 0 && amt <= t.maxReceiveAmount;
}
export const serviceFeeBasisPoints = (t: FeeTerms, dir: Dir) =>
  (dir === "send" ? t.sendFeeBasisPoints : t.receiveFeeBasisPoints) ??
  t.feeBasisPoints;
export const isCurrentServiceFee = (t: FeeTerms, dir: Dir, bps: number) =>
  bps === serviceFeeBasisPoints(t, dir) || bps === t.feeBasisPoints;
export const onchainConfigDraft = (c: OnchainConfig) =>
  new L.AppDataDraft({ identifier: CFG_ID, content: S.encodeSync(ConfigJ)(c) });
export const decodeOnchainConfig = (e: L.AppDataEvent) =>
  e.identifier === CFG_ID
    ? decOpt(ConfigJ)(e.content)
    : Option.none<OnchainConfig>();
export function isClientVersionSupported(c: OnchainConfig, ver: string) {
  const min = c.minClientVersion;
  if (!min) return true;
  if (!S.is(ClientVersion)(ver) || !S.is(ClientVersion)(min)) return false;
  const b = min.split(".").map(Number);
  return ver.split(".").reduce((d, n, i) => d || +n - (b[i] ?? 0), 0) >= 0;
}

const NEXT: Partial<Record<OpStatus | "none", ReadonlyArray<OpStatus>>> = {
  none: ["accepted", "denied", "cancelled"],
  accepted: ["fundsSeen", "fundsReceived", "cancelled"],
  fundsSeen: ["fundsSeen", "fundsReceived", "cancelled", "refunded"],
  fundsReceived: ["completed", "refunded"],
};
export const canOperatorMove = (from: OpStatus | null, to: OpStatus) =>
  NEXT[from ?? "none"]?.includes(to) ?? false;
export const isTerminalStatus = (s: OpStatus): s is Terminal =>
  NEXT[s] === undefined;
const BaseMsg = { v: S.Literal(1), transferId: TransferId };
export const OnchainTransferRefund = S.Union([
  S.Struct({ to: S.Literal("address"), address: AddrText }),
  S.Struct({ to: S.Literal("sender") }),
]);
export type OnchainTransferRefund = typeof OnchainTransferRefund.Type;
const REQ_ERR =
  "amount and payoutAddress for send, refund and paymentRequest for receive";
export const OnchainTransferRequest = S.Struct({
  ...BaseMsg,
  type: S.Literal("request"),
  direction: OnchainTransferDirection,
  amount: opt(PosInt),
  feeBasisPoints: Bps,
  payoutAddress: opt(AddrText),
  refund: opt(OnchainTransferRefund),
  paymentRequest: opt(ReqText),
}).check(
  S.makeFilter(
    (r) =>
      r.direction === "send"
        ? r.amount !== undefined && r.payoutAddress !== undefined
        : r.refund !== undefined && r.paymentRequest !== undefined,
    { expected: REQ_ERR },
  ),
);
export type OnchainTransferRequest = typeof OnchainTransferRequest.Type;
export const OnchainTransferCancel = S.Struct({
  ...BaseMsg,
  type: S.Literal("cancel"),
});
export type OnchainTransferCancel = typeof OnchainTransferCancel.Type;
export const OnchainTransferUpdate = S.Struct({
  ...BaseMsg,
  type: S.Literal("update"),
  revision: PosInt,
  status: OperatorTransferStatus,
  fee: NonNeg,
  sendAmount: PosInt,
  depositAddress: opt(AddrText),
  paymentRequest: opt(ReqText),
  txid: opt(Txid),
  confirmations: opt(NonNeg),
  receivedAmount: opt(NonNeg),
  refundTxid: opt(Txid),
  refundAmount: opt(NonNeg),
  reason: opt(S.String.check(S.isMaxLength(500))),
});
export type OnchainTransferUpdate = typeof OnchainTransferUpdate.Type;
type Update = OnchainTransferUpdate;
export const OnchainTransferMessage = S.Union([
  OnchainTransferRequest,
  OnchainTransferCancel,
  OnchainTransferUpdate,
]);
export type OnchainTransferMessage = typeof OnchainTransferMessage.Type;
export const onchainTransferChannel = L.appMessageChannel(
  APP_NS,
  OnchainTransferMessage,
);
export const newerTransferUpdate = (cur: Update | null, next: Update) =>
  cur === null || next.revision > cur.revision ? next : cur;
const UpdateJ = J(OnchainTransferUpdate);
const encodeStored = S.encodeSync(
  J(OnchainTransferUpdate.mapFields(Struct.omit(["paymentRequest"]))),
);
export function encodeTransferUpdateColumn(u: Update) {
  let out = encodeStored(u);
  for (let r = u.reason ?? ""; out.length > 1000 && r; ) {
    r = r.slice(0, Math.max(0, r.length - (out.length - 1000)));
    out = encodeStored({ ...u, reason: r });
  }
  return out;
}
export const decodeTransferUpdateColumn = (col: string | null) =>
  col === null ? null : Option.getOrNull(decOpt(UpdateJ)(col));
export type OnchainTransferPhase =
  | Terminal
  | "waitingForDetails"
  | "readyToSend"
  | "sent"
  | "awaitingDeposit"
  | "depositSeen"
  | "depositConfirming"
  | "shortDeposit"
  | "waitingForEcash";
export type OnchainTransferPhaseInput = {
  readonly direction: Dir;
  readonly update: Update | null;
  readonly userCancelledAtSec: number | null;
  readonly sentAtSec: number | null;
  readonly requestPaid: boolean;
  readonly payoutTxid: string | null;
};
type Phase = OnchainTransferPhase;
type PhaseIn = OnchainTransferPhaseInput;
export const canUserCancel = (p: Phase) =>
  p === "waitingForDetails" || p === "readyToSend" || p === "awaitingDeposit";
export function onchainTransferPhase(i: PhaseIn): Phase {
  const u = i.update;
  const s = u?.status ?? null;
  let p: Phase;
  if (i.direction === "send") {
    if (s && isTerminalStatus(s)) p = s;
    else if (i.sentAtSec !== null || s === "fundsSeen" || s === "fundsReceived")
      p = i.payoutTxid ? "completed" : "sent";
    else p = s === "accepted" ? "readyToSend" : "waitingForDetails";
  } else if (i.requestPaid) p = "completed";
  else if (
    (s === "fundsSeen" || s === "fundsReceived") &&
    (u?.receivedAmount ?? Infinity) < (u?.sendAmount ?? 0)
  )
    p = "shortDeposit";
  else if (s === "fundsSeen")
    p = (u?.confirmations ?? 0) > 0 ? "depositConfirming" : "depositSeen";
  // Operator `completed` alone never credits ecash; only receives naming the request do.
  else if (s === "fundsReceived" || s === "completed") p = "waitingForEcash";
  else if (s === null) p = "waitingForDetails";
  else p = s === "accepted" ? "awaitingDeposit" : s;
  return i.userCancelledAtSec !== null && canUserCancel(p) ? "cancelled" : p;
}
