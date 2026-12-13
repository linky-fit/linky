import { createAppOwner, OwnerSecret } from "@evolu/common";
import * as Lsh from "@linky-fit/linkshu";
import * as Lstr from "@linky-fit/linkstr";
import * as Lsync from "@linky-fit/linksync";
import * as Oncha from "@linky-fit/onchain-transfer";
import {
  type BankOfferStatus,
  bankPaymentOfferMessageText,
} from "@linky-fit/proxy-payment";
import { bech32 } from "@scure/base";
import { Schema } from "effect";
import type { UnsignedEvent } from "nostr-tools";
import type { OnchainTransferView } from "../lib/wallet";
import type * as Plat from "../platform";
import { makeAppRegistry } from "../registry";
type Sp<S extends string> = S extends `${infer A} ${infer B}` ? A | Sp<B> : S;
export function nulls<S extends string>(s: S): Record<Sp<S>, null>;
export function nulls(s: string) {
  return Object.fromEntries(s.split(" ").map((k) => [k, null]));
}
const noop = () => {};
const okVoid = () => Promise.resolve();
export const memoryKv = (initial: Record<string, string> = {}) => {
  const items = new Map(Object.entries(initial));
  const kv: Plat.KeyValuePort = {
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => void items.set(k, v),
    removeItem: (k) => void items.delete(k),
    keys: () => [...items.keys()],
    trySetItem: (k, v) => (items.set(k, v), true),
  };
  return { items, kv };
};
export const testPlatformPorts = (
  ov: Partial<Plat.PlatformPorts> = {},
): Plat.PlatformPorts => ({
  kv: memoryKv().kv,
  secrets: {
    read: (): Promise<Plat.SecretRead> => Promise.resolve({ _tag: "Missing" }),
    readCashuMnemonic: () => Promise.resolve(null),
    writeCashuMnemonic: okVoid,
    adoptIdentity: okVoid,
    persistActiveNsec: okVoid,
    clearIdentity: okVoid,
  },
  config: {
    evoluRelayDefaults: [],
    isE2e: false,
    isDev: false,
    mainMintUrl: "https://cashu.cz",
    appVersion: "test",
    nostrRelays: {
      allowInsecureLocalhostRelays: false,
      pinnedRelays: [],
      searchRelays: [],
    },
    npubCash: { serverUrl: "https://npub.linky.fit", upstreamUrl: null },
    lnurlProxyOrigin: null,
    onchainOperator: null,
    recommendedRelays: { nostr: [], evolu: [] },
  },
  lifecycle: {
    reload: noop,
    deferUpdateWhile: noop,
    withTabLockIfFree: ({ fn }) => fn(),
    isOnline: () => true,
  },
  device: {
    preferredLanguage: () => "",
    requiresMotionPermission: () => false,
  },
  wallet: { keyValueStore: Lsh.inMemoryKeyValueStore },
  ...ov,
});
export const memoryKvPorts = (initial: Record<string, string> = {}) => {
  const { items, kv } = memoryKv(initial);
  return { items, ports: testPlatformPorts({ kv }) };
};
export const signedInSession = (
  secrets: Partial<Plat.SessionSecrets> = {},
): Plat.SignedInSession => ({
  _tag: "SignedIn",
  secrets: {
    nsec: "nsec1test",
    ...nulls("appMnemonic cashuMnemonic slip39Seed"),
    ...secrets,
  },
  degraded: false,
});
export const makeTestAppRegistry = ({
  ports = testPlatformPorts(),
  session = signedInSession(),
}: {
  readonly ports?: Plat.PlatformPorts;
  readonly session?: Plat.SessionState;
} = {}) => makeAppRegistry({ ports, session });
const unixSec = (v: number | null | undefined): Lstr.UnixSeconds | null =>
  v === null || v === undefined ? null : Lstr.UnixSeconds.make(v);
export const createLinkyBankPaymentOfferEvent = (a: {
  amountText: string;
  amountSat?: number | null;
  bankPaidAtSec?: number | null;
  clientId: string;
  createdAt: number;
  currency?: string | null;
  expiresAtSec?: number | null;
  extensionSec?: number | null;
  initiatedAtSec?: number | null;
  offererPublicKey?: string;
  offerId?: string;
  recipientPublicKey: string;
  senderPublicKey: string;
  spdPayload?: string | null;
  status?: BankOfferStatus;
}): UnsignedEvent => {
  const status = a.status ?? "offered";
  const offerId = Lstr.BankOfferId.make(a.offerId ?? a.clientId);
  const offerer = Lstr.Pubkey.make(a.offererPublicKey ?? a.senderPublicKey);
  const sentAt = Lstr.UnixSeconds.make(a.createdAt);
  const content = Lstr.encodeBankOfferContent({
    amountSat: a.amountSat ?? null,
    amountText: a.amountText,
    bankPaidAtSec:
      unixSec(a.bankPaidAtSec) ?? (status === "bank_paid" ? sentAt : null),
    currency: a.currency ?? null,
    expiresAtSec: unixSec(a.expiresAtSec),
    extensionSec: a.extensionSec ?? null,
    initiatedAtSec:
      unixSec(a.initiatedAtSec) ?? (status === "offered" ? sentAt : null),
    offerId,
    offerer,
    spdPayload: a.spdPayload ?? null,
    status,
    statusUpdatedAtSec: sentAt,
    text: bankPaymentOfferMessageText(a.amountText, status, a.extensionSec),
  });
  return {
    content,
    created_at: a.createdAt,
    kind: Lstr.BANK_OFFER_KIND,
    pubkey: a.senderPublicKey,
    tags: [
      ["p", a.recipientPublicKey],
      ["p", a.senderPublicKey],
      ["client", a.clientId],
      ["offer", offerId],
      ["offerer", offerer],
      ["linky", Lstr.BANK_OFFER_VALUE],
      ["status", status],
    ],
  };
};
const dec = Schema.decodeUnknownSync;
const MINT = "https://mint.example";
export const createStoredProofFixture = (
  i: {
    amount?: number;
    id?: string;
    mint?: string;
    operationId?: string | null;
    secret?: string;
    state?: Lsh.StoredProof["state"];
  } = {},
): Lsh.StoredProof =>
  dec(Lsh.StoredProof)({
    id: i.id ?? "AAAAAAAAAAAAAAAAAAAAAA",
    mint: i.mint ?? MINT,
    unit: "sat",
    keysetId: "009a1f293253e41e",
    amount: i.amount ?? 100,
    secret: i.secret ?? `secret-${i.id ?? "a"}`,
    C: `02${"ab".repeat(32)}`,
    dleq: null,
    state: i.state ?? "available",
    operationId: i.operationId ?? null,
    createdAt: 1,
  });
export const createTransferFixture = (
  i: {
    amount?: number;
    error?: string | null;
    id?: string;
    kind?: "send" | "receive" | "deferredReceive";
    mint?: string;
    status?: Lsh.StoredOperation["status"];
    tokenText?: string;
    unit?: string;
  } = {},
): Lsh.StoredOperation =>
  dec(Lsh.StoredOperation)({
    ...nulls(
      "keysetId feeReserve inputsTotal quoteId invoice sourceMint counter locked expiresAt",
    ),
    id: i.id ?? "AQEBAQEBAQEBAQEBAQEBAQ",
    kind: i.kind ?? "send",
    status: i.status ?? "issued",
    mint: i.mint ?? MINT,
    unit: i.unit ?? "sat",
    amount: i.amount ?? 100,
    createdAt: 1,
    tokenText: i.tokenText ?? "cashuBtest",
    error: i.error ?? null,
  });
export const buildCashuToken = ({
  amounts = [21],
  lockedTo,
  memo,
  mint = MINT,
  secretPrefix = "secret",
  unit,
}: {
  amounts?: readonly number[];
  lockedTo?: string;
  memo?: string;
  mint?: string;
  secretPrefix?: string;
  unit?: string;
} = {}): string => {
  const proofs = amounts.map((amount, idx) => ({
    amount,
    C: `02${idx.toString(16).padStart(64, "0")}`,
    id: "009a1f293253e41e",
    secret:
      lockedTo === undefined
        ? `${secretPrefix}-${idx}`
        : JSON.stringify([
            "P2PK",
            { nonce: `${idx}`.padStart(64, "0"), data: lockedTo, tags: [] },
          ]),
  }));
  const payload = JSON.stringify({
    token: [{ mint, proofs }],
    ...(unit === undefined ? {} : { unit }),
    ...(memo === undefined ? {} : { memo }),
  });
  return `cashuA${btoa(payload).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")}`;
};
export const reencodeCashuToken = (token: string) => {
  const d = Lsh.decodeTokenText(token);
  if (d === null) throw new Error("Test token does not decode");
  return {
    v4: Lsh.encodeToken(d),
    payload: JSON.stringify({
      id: "request-1",
      mint: d.mint,
      unit: d.unit,
      proofs: d.proofs,
    }),
  };
};
export const invoiceTimestamp = 1_750_000_000;
const words = (v: number, size = 0): number[] => {
  const out: number[] = [];
  do {
    out.unshift(v % 32);
    v = Math.floor(v / 32);
  } while (v > 0);
  while (out.length < size) out.unshift(0);
  return out;
};
const field = (tag: number, data: number[]) => [
  tag,
  ...words(data.length, 2),
  ...data,
];
export const makeLightningInvoice = (amount = "20u", expiry = 3600): string =>
  bech32.encode(
    `lnbc${amount}`,
    [
      ...words(invoiceTimestamp, 7),
      ...field(1, bech32.toWords(new Uint8Array(32).fill(1))),
      ...field(
        13,
        bech32.toWords(new TextEncoder().encode("Username purchase")),
      ),
      ...field(6, words(expiry)),
      ...new Array<number>(104).fill(0),
    ],
    5000,
  );
export const makeTestLinkyStore = (
  seed = 1,
  dbOptions: { readonly holdSync?: boolean } = {},
) => {
  const appOwner = createAppOwner(
    OwnerSecret.orThrow(new Uint8Array(32).fill(seed)),
  );
  const db = Lsync.makeInMemoryShardDb<Lsync.LinkyDbSchema>(
    Lsync.linkyTableColumns,
    dbOptions,
  );
  return { appOwner, db, store: Lsync.createLinkyStore(db, appOwner) };
};
export const createSecretKey = (lastByte: number): Uint8Array => {
  const k = new Uint8Array(32);
  k[31] = lastByte;
  return k;
};
export const REGTEST_ADDRESS = "bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080";
export const MAINNET_ADDRESS = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
export const onchainConfigFixture = (
  ov: Partial<Omit<Oncha.OnchainConfig, "minReceiveAmount">> & {
    readonly minReceiveAmount?: number | undefined;
  } = {},
): Oncha.OnchainConfig => {
  const { minReceiveAmount, ...rest } = ov;
  const min =
    "minReceiveAmount" in ov
      ? minReceiveAmount
      : Oncha.DEFAULT_MIN_RECEIVE_AMOUNT;
  return {
    v: 1,
    feeBasisPoints: 100,
    paused: false,
    description: "Transfers by hand.",
    amounts: Oncha.DEFAULT_TRANSFER_AMOUNTS,
    maxReceiveAmount: Oncha.DEFAULT_MAX_RECEIVE_AMOUNT,
    ...(min === undefined ? {} : { minReceiveAmount: min }),
    mintUrl: MINT,
    network: "regtest",
    explorerUrl: "https://explorer.example",
    ...rest,
  };
};
export const onchainTransferUpdateFixture = (
  transferId: Lsync.OnchainTransferId,
  ov: Partial<Oncha.OnchainTransferUpdate> = {},
): Oncha.OnchainTransferUpdate => ({
  v: 1,
  type: "update",
  transferId,
  revision: 1,
  status: "accepted",
  fee: 1_000,
  sendAmount: 101_000,
  ...ov,
});
export const onchainTransferViewFixture = (
  ov: Partial<OnchainTransferView> = {},
): OnchainTransferView => ({
  ...nulls("update depositAddress operatorPaymentRequest foundPayoutTxid"),
  id: Lsync.createId<"OnchainTransfer">(),
  createdAtSec: 1_700_000_000,
  direction: "send",
  amount: 100_000,
  fee: 1_000,
  sendAmount: 101_000,
  phase: "waitingForDetails",
  payoutAddress: REGTEST_ADDRESS,
  anyAmount: false,
  ...ov,
});
export {
  contactIdFor,
  DUE,
  HOUR,
  recurringOrderFixture,
  recurringPaymentIdFor,
} from "@linky-fit/recurring-payment/testing";
export const walletBalancesOf = (
  perMint: Record<string, number>,
): Lsh.WalletBalances => {
  const entries = Object.entries(perMint).map(([mint, amount]) => ({
    mint: Lsh.MintUrl.make(mint),
    amount: Lsh.NonNegativeAmount.make(amount),
  }));
  const amounts = entries.map((e) => e.amount);
  return new Lsh.WalletBalances({
    total: Lsh.NonNegativeAmount.make(amounts.reduce((s, a) => s + a, 0)),
    spendable: Lsh.NonNegativeAmount.make(Math.max(0, ...amounts)),
    perMint: entries,
  });
};
export const memorySecretStore = (init: Record<string, string> = {}) => {
  const items = new Map(Object.entries(init));
  const store: Plat.SecretStore = {
    read: (k) => Promise.resolve(items.get(k) ?? null),
    writeSet: (e) => {
      for (const [k, v] of Object.entries(e)) items.set(k, v);
      return Promise.resolve();
    },
    remove: (k) => Promise.resolve(void items.delete(k)),
  };
  return { items, store };
};
export const enqueueReceiptOf = (
  ref: Lstr.OutboxRef,
  clientId: Lstr.ClientId,
  sentAt = Lstr.UnixSeconds.make(1_730_000_000),
) =>
  new Lstr.EnqueueReceipt({
    jobId: Lstr.OutboxJobId.make("j1"),
    ref,
    rumorId: Lstr.RumorId.make("12".repeat(32)),
    clientId,
    sentAt,
  });
export const paymentNoticeReceiptOf = (
  clientId: Lstr.ClientId,
  sentAt = Lstr.UnixSeconds.make(1_730_000_000),
) =>
  new Lstr.PaymentNoticeReceipt({
    rumorId: Lstr.RumorId.make("34".repeat(32)),
    clientId,
    sentAt,
    recipientCopy: new Lstr.WrapDelivery({
      wrapId: Lstr.WrapId.make("cc".repeat(32)),
      acceptedBy: [Lstr.RelayUrl.make("wss://relay.example")],
      rejectedBy: [],
    }),
  });
export const autoswapEstimateOf = (m: {
  readonly sourceMint: string;
  readonly targetMint: string;
  readonly amount?: number;
  readonly lightningFeeReserve?: number;
  readonly inputFee?: number;
  readonly totalFromSource?: number;
}) =>
  dec(Lsh.AutoswapEstimate)({
    amount: 50,
    lightningFeeReserve: 2,
    inputFee: 1,
    totalFromSource: 53,
    ...m,
  });
export const autoswapReceiptOf = (m: {
  readonly sourceMint: string;
  readonly targetMint: string;
  readonly movedAmount?: number;
  readonly feePaid?: number;
  readonly operationId?: string;
}) =>
  dec(Lsh.AutoswapReceipt)({
    movedAmount: 50,
    feePaid: 3,
    operationId: "AAAAAAAAAAAAAAAAAAAAAA",
    ...m,
  });
