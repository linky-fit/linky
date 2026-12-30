import {
  ContactId,
  createId,
  transactionIdForOperation,
  transactionIdForQuote,
} from "@linky-fit/linksync";
import {
  buildPaymentAmountAttempts,
  buildPaymentFailureAmountAttempts,
  encodePaymentRequestPayload,
  getLightningInvoicePreview,
  parseBolt11AmountMsat,
  isAllowedPaymentRequestPostUrl,
  isRetryablePaymentAmountFailure,
  mintMoveCovers,
  postPaymentRequestPayload,
  rankSendMints,
  type Amount,
  type AutoswapReceipt,
  type MeltCost,
  type MeltReceipt,
  type MintUrl,
  type P2pkPubkey,
  type PaymentPending,
  type PostPaymentRequestPayloadOutcome,
  type QuoteId,
  type SendReceipt,
  type WalletBalances,
} from "@linky-fit/linkshu";
import {
  decodeNpub,
  ClientId,
  type PaymentNoticeContext,
} from "@linky-fit/linkstr";
import { Array as Arr, Exit, Option, Predicate, Result } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { reportAppLog } from "../../inspector/appLog";
import { getMintFeePpk } from "../../lib/mintInfoHelpers";
import { trustedMintsAtom } from "./mintTrust";
import type {
  LnurlPayPreview,
  LnurlPaySuccessAction,
} from "@linky-fit/linkshu";
import {
  inferLightningAddressFromLnurlTarget,
  makeLnurlInvoiceFetcher,
} from "../../lib/lnurlPay";
import { lnurlPayFixedAmountSat } from "../../lib/lnurlLookup";
import {
  normalizeMintUrl,
  toMintUrl,
  isHiddenTestMint,
} from "../../utils/mint";
import { LocalizedError } from "../../utils/localizedError";
import type { ReplyContext } from "../messages/chat";
import {
  earlierPaymentOf,
  hasPendingPaymentFor,
  type EarlierPayment,
} from "../../lib/paymentRequestStatus";
import { publishCashuMessagePayment } from "../../lib/publishCashuMessagePayment";
import { reportCashuSendForgotten } from "../../lib/cashuSendInspector";
import { mintMoveError, walletError } from "../../lib/walletError";
import { isSpellingOf } from "../../lib/mintSpelling";
import {
  reportPaymentRequestDelivery,
  reportPaymentRequestLightningMove,
  reportPaymentRequestPlanned,
} from "../../lib/paymentRequestInspector";
import type { CashuPaymentRequestMessageInfo } from "../../lib/paymentRequestMessage";
import { paymentBalances, visibleWalletBalances } from "../../lib/testMintGate";
import type {
  ContactPayRowLike,
  ContactRowLike,
  LoggedPaymentEventParams,
  PaymentMethod,
} from "../../types/appTypes";
import {
  linkshuCommandsAtom,
  type LinkshuCommands,
  type MeltCashuInvoiceArgs,
} from "../linkshu/commands";
import { chatWritesAtom, type ChatWrites } from "../messages/chatWrites";
import {
  linkstrCommands,
  type LinkstrCommands,
} from "@linky-fit/linkstr-react";
import { platformAtom } from "../platform";
import { allowTestMintsAtom } from "../session/settings";
import { currentNpubAtom, currentNsecAtom } from "../session/session";
import { defaultMintAtom } from "./defaultMint";
import {
  historyLoadedAtom,
  transactionRecordsAtom,
  walletOperationsAtom,
} from "./history";
import { mintInfoByUrlAtom } from "./mintInfo";
import {
  attemptAtMints,
  mintRefusalOf,
  mintReachabilityAtom,
  type MintReachability,
  type MintRefusal,
} from "./mintReachability";
import { planDefaultMintMove, type ConfirmedMintMove } from "./moveFunds";
import {
  planPaymentRequestMint,
  sendFeeAllowance,
  type PaymentRequestMintPlan,
} from "./paymentRequestPlan";
import { walletOpsAtom, type WalletOps } from "./opQueue";
import { logPayStep, paymentLogAtom, type PaymentLog } from "./paymentLog";

/** Whether the wallet can pay an amount from one mint. */
export type FundsCheck =
  | { readonly _tag: "Covered" }
  | { readonly _tag: "Insufficient" }
  /** Only a move into the default mint makes one mint cover it; the user confirms it first. */
  | {
      readonly _tag: "NeedsMintMove";
      readonly fromMint: MintUrl;
      readonly toMint: MintUrl;
      /** The payment the move is for. */
      readonly amountSat: number;
    };

type Shortfall = Exclude<FundsCheck, { readonly _tag: "Covered" }>;
interface Busy {
  readonly _tag: "Busy";
}
interface Failed {
  readonly _tag: "Failed";
  readonly error: LocalizedError;
}
interface Invalid {
  readonly _tag: "Invalid";
}
/** The device is offline or the mint could not be reached. */
interface NetworkFailure {
  readonly _tag: "NetworkError";
}

export type PayInvoiceOutcome =
  | { readonly _tag: "Paid"; readonly receipt: MeltReceipt }
  /** The mint took the melt but has not settled it; recovery finishes it. */
  | { readonly _tag: "Pending"; readonly pending: PaymentPending }
  | Shortfall
  | Busy
  | Failed
  | Invalid
  | NetworkFailure;

/** Why an LNURL payment of one amount failed; nothing was sent. */
interface AddressAttemptFailure {
  readonly _tag: "AttemptFailed";
  readonly error: LocalizedError;
  readonly network: boolean;
  /** The mints a lower amount may be paid from; empty unless nothing was sent for want of funds. */
  readonly lowerAt: ReadonlyArray<MintUrl>;
}

export type PayLightningAddressOutcome =
  | {
      readonly _tag: "Paid";
      readonly receipt: MeltReceipt;
      readonly lightningAddress: string | null;
      readonly successAction: LnurlPaySuccessAction | null;
    }
  | { readonly _tag: "Pending"; readonly pending: PaymentPending }
  | { readonly _tag: "InvalidAmount" }
  | Shortfall
  | Busy
  | Failed
  | Invalid
  | NetworkFailure;

export interface ContactPayment {
  readonly amountSat: number;
  readonly contact: ContactRowLike;
  /** Records only the completed payment, not failed steps. */
  readonly logCompletedOnly?: boolean;
  /** Travels as the token's memo and is kept as the transaction note. */
  readonly memo?: string | null;
  readonly paymentNoticeContext?: PaymentNoticeContext;
  readonly paymentNoticeOfferId?: string;
  /** Checked before the token is made and again before it is sent. */
  readonly isPaymentAuthorized?: () => boolean;
  readonly replyContext?: ReplyContext | null;
}

export type PayContactOutcome =
  | { readonly _tag: "PeerMintMove"; readonly move: ConfirmedMintMove }
  | { readonly _tag: "NoSharedMint" }
  | { readonly _tag: "MissingInbox" }
  | {
      readonly _tag: "Sent";
      readonly receipt: SendReceipt;
      readonly contactId: ContactId;
      /** The token is stored and still awaits relay acceptance. */
      readonly queued: boolean;
      readonly publishErrors: ReadonlyArray<string>;
    }
  | { readonly _tag: "AuthorizationChanged" }
  | { readonly _tag: "MissingIdentity" }
  | { readonly _tag: "MissingContactNpub" }
  | { readonly _tag: "InvalidContact" }
  | { readonly _tag: "Insufficient" }
  | {
      readonly _tag: "Failed";
      readonly deliveryUncertain?: true;
      readonly error: LocalizedError;
    }
  | NetworkFailure
  | Busy;

/** A priced way to pay a NUT-18 request; `amount + fee` leaves the wallet. */
export type PaymentRequestQuote =
  | {
      readonly _tag: "Direct";
      readonly amount: number;
      readonly fee: number;
      readonly mint: MintUrl;
      /** The request's `mf`, sent on top of `amount`; part of `fee`. */
      readonly methodFee: number;
    }
  | {
      readonly _tag: "Lightning";
      readonly amount: number;
      readonly fee: number;
      readonly sourceMint: MintUrl;
      readonly targetMint: string;
      /** The target joins the user's mint list once they agree. */
      readonly addsMint: boolean;
      /** What the move issues at the target: the amount plus the send's fee allowance. */
      readonly moveAmount: number;
    };

export type QuotePaymentRequestOutcome =
  | PaymentRequestQuote
  | Shortfall
  /** The Lightning target cannot lock proofs to the request's key (NUT-11). */
  | { readonly _tag: "LockingUnsupported" }
  | Failed
  | NetworkFailure;

export interface PaymentRequestPayment {
  readonly request: CashuPaymentRequestMessageInfo;
  readonly quote: PaymentRequestQuote;
  /** The contact of the request's nostr transport; null pays its POST target. */
  readonly recipient: ContactRowLike | null;
  readonly replyContext?: ReplyContext | null;
  /** Checked before anything moves and again before the payload is sent. */
  readonly isPaymentAuthorized?: () => boolean;
}

export type PayPaymentRequestOutcome =
  | { readonly _tag: "AlreadyQueued" }
  | { readonly _tag: "MissingInbox" }
  | {
      readonly _tag: "Paid";
      readonly receipt: SendReceipt;
      /** The recipient's conversation; null for a POST target. */
      readonly contactId: ContactId | null;
      /** The payload message is stored but no relay took it yet. */
      readonly queued: boolean;
    }
  | { readonly _tag: "AuthorizationChanged" }
  | { readonly _tag: "MissingIdentity" }
  | { readonly _tag: "InvalidContact" }
  | { readonly _tag: "NoTransport" }
  | { readonly _tag: "InsecureTransport" }
  | { readonly _tag: "LockingUnsupported" }
  | {
      readonly _tag: "Failed";
      readonly error: LocalizedError;
      /** The Lightning move already put the sats at this mint, where they stay. */
      readonly movedTo: string | null;
    }
  /** Nothing left the wallet; a failure after a Lightning move is `Failed` with `movedTo`. */
  | NetworkFailure
  | Busy;

export interface LightningInvoiceQuote {
  readonly _tag: "Quoted";
  readonly amount: number;
  /** The most the payment can cost beyond `amount`: the Lightning fee reserve and cashu input fees; unused reserve comes back. */
  readonly fee: number;
  readonly mint: MintUrl;
  readonly quoteId: QuoteId;
  /** `amount + fee`: the most paying with this quote may take. */
  readonly maxTotal: Amount;
}

export type QuoteLightningInvoiceOutcome =
  | LightningInvoiceQuote
  | { readonly _tag: "Invalid" }
  | { readonly _tag: "Insufficient" }
  | Failed
  | NetworkFailure;

interface SendingOptions {
  /** Runs once the payment leaves the wallet's checks, before any mint call. */
  readonly onSending?: () => void;
}

export interface PayInvoiceOptions extends SendingOptions {
  readonly sourceMint?: MintUrl | undefined;
  /** The amount to pay an amountless invoice with; ignored when the invoice names its own. */
  readonly amountSat?: number | undefined;
  /** The quote the user confirmed; the payment uses it and never costs more than its `maxTotal`. */
  readonly quote?: LightningInvoiceQuote | undefined;
}

/** A payment runs while the user waits: offline it fails with `NetworkError`, it is never queued for later. */
export interface PaymentsCommands {
  readonly fundsFor: (amountSat: number) => Promise<FundsCheck>;
  readonly payLightningInvoice: (
    invoice: string,
    options?: PayInvoiceOptions,
  ) => Promise<PayInvoiceOutcome>;
  /**
   * Prices an invoice at the mint that would pay it; nothing moves.
   * `amountSat` is what an amountless invoice would be paid; ignored otherwise.
   */
  readonly quoteLightningInvoice: (
    invoice: string,
    amountSat?: number,
    sourceMint?: MintUrl,
  ) => Promise<QuoteLightningInvoiceOutcome>;
  readonly payLightningAddress: (
    args: {
      readonly lnAddress: string;
      readonly amountSat: number;
      readonly contact: ContactPayRowLike | null;
      readonly comment?: string | null;
      /** The pay request the user confirmed, reused for the invoice request. */
      readonly preview?: LnurlPayPreview | null;
      /** `amountSat` is the whole balance, to be lowered until the fee fits; any other amount is paid in full or not at all. */
      readonly sendsAll?: boolean;
    },
    options?: SendingOptions,
  ) => Promise<PayLightningAddressOutcome>;
  readonly payContact: (
    payment: ContactPayment,
    options?: SendingOptions,
  ) => Promise<PayContactOutcome>;
  /** Picks and prices the mint a NUT-18 request of `amountSat` is paid from. */
  readonly quotePaymentRequest: (
    request: CashuPaymentRequestMessageInfo,
    amountSat: number,
    sourceMint?: MintUrl,
  ) => Promise<QuotePaymentRequestOutcome>;
  /** Pays a quoted request over its transport; plain-http POST only in development builds. */
  readonly payPaymentRequest: (
    payment: PaymentRequestPayment,
    options?: SendingOptions,
  ) => Promise<PayPaymentRequestOutcome>;
}

export interface PaymentsDeps {
  /** Accepts plain-http payment request POST targets (development builds). */
  readonly allowHttpPost: boolean;
  readonly allowTestMints: boolean;
  readonly chat: Pick<
    ChatWrites,
    "appendLocalNostrMessage" | "latestMessages" | "updateLocalNostrMessage"
  >;
  readonly defaultMint: string | null;
  readonly currentNpub: string | null;
  readonly currentNsec: string | null;
  readonly isOnline: () => boolean;
  readonly linkshu: Pick<
    LinkshuCommands,
    | "autoswapCashu"
    | "cashuTransferLifecycle"
    | "checkCashuTransfer"
    | "estimateAutoswapCashu"
    | "fetchMintInfo"
    | "meltCashuInvoice"
    | "quoteCashuMelt"
    | "quoteCashuSend"
    | "readWalletBalances"
    | "sendCashuToken"
  >;
  readonly linkstr: Pick<
    LinkstrCommands,
    | "enqueueOutbox"
    | "sendPaymentNotice"
    | "fetchPeerPreferences"
    | "resolvePaymentRequestRelays"
  >;
  readonly logPaymentEvent: PaymentLog["logPaymentEvent"];
  readonly writePaymentRow: PaymentLog["writePaymentRow"];
  /** See `AppConfig.lnurlProxyOrigin`. */
  readonly lnurlProxyOrigin: string | null;
  /** The stored NUT-02 input fee of a mint in the user's list; null when unknown. */
  readonly mintFeePpk: (mint: string) => number | null;
  readonly mintReachability: MintReachability;
  readonly ops: Pick<WalletOps, "runExclusiveTask">;
  /** An earlier payment that stands in the way of paying this request again. */
  readonly earlierPaymentOf: (
    request: CashuPaymentRequestMessageInfo,
  ) => EarlierPayment | null;
  /** The user's mint list, default mint first, without hidden test mints. */
  readonly userMints: () => ReadonlyArray<string>;
}

const BUSY: Busy = { _tag: "Busy" };
const isMintUnreachable = (error: unknown): boolean =>
  Predicate.isTagged(error, "MintUnreachable");
const NETWORK_FAILURE: NetworkFailure = { _tag: "NetworkError" };

const describePostFailure = (
  outcome: Exclude<PostPaymentRequestPayloadOutcome, { _tag: "Delivered" }>,
): string => {
  switch (outcome._tag) {
    case "HttpError":
      return `Payment request POST ${outcome.status}`;
    case "NetworkError":
      return outcome.detail;
    case "InsecureUrl":
      return "Payment request POST url is not https";
  }
};

export const makePaymentsCommands = (deps: PaymentsDeps): PaymentsCommands => {
  const { linkshu, logPaymentEvent, ops } = deps;
  const fetchLnurlInvoiceForTarget = makeLnurlInvoiceFetcher(
    deps.lnurlProxyOrigin,
  );

  const balances = async (sourceMint?: MintUrl): Promise<WalletBalances> =>
    paymentBalances(
      visibleWalletBalances(
        await linkshu.readWalletBalances(),
        deps.allowTestMints,
      ),
      sourceMint,
    );

  const shortfall = (current: WalletBalances, amountSat: number): Shortfall => {
    const plan = planDefaultMintMove(current.perMint, deps.defaultMint);
    return plan !== null &&
      mintMoveCovers({ plan, amount: amountSat, spendable: current.spendable })
      ? {
          _tag: "NeedsMintMove",
          fromMint: plan.fromMint,
          toMint: plan.toMint,
          amountSat,
        }
      : { _tag: "Insufficient" };
  };

  /** Checked once a step failed, since the device can go offline mid-payment. */
  const isNetworkFailure = (error: unknown): boolean =>
    !deps.isOnline() || isMintUnreachable(error);

  const sendMints = (current: WalletBalances, amountSat: number) =>
    rankSendMints({
      balances: current.perMint,
      isPreferredMint: isSpellingOf(deps.defaultMint),
      amount: amountSat,
    });

  /** Runs `attempt` at the first of `mints` that can pay; see `attemptAtMints`. */
  const atMints = <A>(
    mints: Arr.NonEmptyReadonlyArray<MintUrl>,
    attempt: (mint: MintUrl) => Promise<A>,
    refusal: (outcome: A) => MintRefusal | null,
  ) =>
    attemptAtMints({
      mints,
      attempt,
      refusal,
      reachability: deps.mintReachability,
      isOnline: deps.isOnline,
    });

  /**
   * The amount an invoice is paid: its own, else the one entered for an
   * amountless invoice when that is a whole positive number.
   */
  const invoiceAmount = (
    preview: { readonly amountSat: number | null } | null,
    entered: number | undefined,
  ): { readonly amountSat: number | null; readonly amountless: boolean } => {
    if (preview?.amountSat != null)
      return { amountSat: preview.amountSat, amountless: false };
    const valid =
      entered !== undefined && Number.isSafeInteger(entered) && entered > 0;
    return { amountSat: valid ? entered : null, amountless: true };
  };

  const melt = async (
    args: MeltCashuInvoiceArgs,
  ): Promise<
    Result.Result<
      MeltReceipt,
      {
        error: LocalizedError;
        pending: PaymentPending | null;
        network: boolean;
        refusal: MintRefusal | null;
      }
    >
  > => {
    try {
      const outcome = await linkshu.meltCashuInvoice(args);
      if (Result.isSuccess(outcome)) return Result.succeed(outcome.success);
      return Result.fail({
        error: walletError(outcome.failure, "payNotCompleted"),
        pending:
          outcome.failure._tag === "PaymentPending" ? outcome.failure : null,
        network: isNetworkFailure(outcome.failure),
        refusal: mintRefusalOf(outcome.failure),
      });
    } catch (error) {
      return Result.fail({
        error: walletError(error, "payNotCompleted"),
        pending: null,
        network: isNetworkFailure(error),
        refusal: mintRefusalOf(error),
      });
    }
  };

  const meltRefusal = (outcome: Awaited<ReturnType<typeof melt>>) =>
    Result.isFailure(outcome) ? outcome.failure.refusal : null;

  const failureRefusal = <A>(outcome: Result.Result<A, unknown>) =>
    Result.isFailure(outcome) ? mintRefusalOf(outcome.failure) : null;

  const logPendingMelt = (
    pending: PaymentPending,
    method: PaymentMethod,
    details: Record<string, string | null>,
    contactId: string | null,
    note: string | null,
  ) =>
    logPaymentEvent({
      direction: "out",
      status: "ok",
      transactionId: transactionIdForOperation(pending.operationId),
      amount: pending.amount,
      details: { ...details, meltQuoteId: pending.quoteId },
      fee: null,
      mint: pending.mint,
      note,
      unit: "sat",
      error: null,
      contactId,
      method,
      phase: "melt",
    });

  const fundsFor: PaymentsCommands["fundsFor"] = async (amountSat) => {
    const current = await balances();
    if (amountSat <= current.spendable) return { _tag: "Covered" };
    return shortfall(current, amountSat);
  };

  const payLightningInvoice: PaymentsCommands["payLightningInvoice"] = async (
    invoice,
    options,
  ) => {
    const normalized = invoice.trim();
    if (!normalized) return { _tag: "Invalid" };
    if (!deps.isOnline()) return NETWORK_FAILURE;
    const preview = getLightningInvoicePreview(normalized);
    const { amountSat, amountless } = invoiceAmount(
      preview,
      options?.amountSat,
    );
    const current = await balances(options?.sourceMint);
    if (amountSat !== null && amountSat > current.spendable)
      return shortfall(current, amountSat);
    if (current.spendable <= 0) return { _tag: "Insufficient" };

    const paid = await ops.runExclusiveTask(
      async (): Promise<PayInvoiceOutcome> => {
        // An amountless invoice without an entered amount cannot pre-select
        // by size; any funded mint may quote it, so fall back to the 1-sat
        // threshold and let the mint answer. A confirmed quote binds its
        // price to its mint, so it never falls back.
        const quote = options?.quote;
        const eligible = sendMints(current, amountSat ?? 1);
        const mints = quote
          ? eligible.filter((mint) => mint === quote.mint)
          : eligible;
        if (!Arr.isReadonlyArrayNonEmpty(mints))
          return { _tag: "Insufficient" };
        options?.onSending?.();
        const details = { lightningInvoice: normalized };
        const note = preview?.description ?? null;
        const { outcome } = await atMints(
          mints,
          (mint) =>
            melt({
              invoice: normalized,
              mint,
              amountSat:
                amountless && amountSat !== null ? amountSat : undefined,
              confirmed: quote && {
                quoteId: quote.quoteId,
                maxTotal: quote.maxTotal,
              },
            }),
          meltRefusal,
        );
        if (Result.isFailure(outcome)) {
          const { error, pending, network } = outcome.failure;
          if (pending !== null) {
            logPendingMelt(pending, "lightning_invoice", details, null, note);
            return { _tag: "Pending", pending };
          }
          return network ? NETWORK_FAILURE : { _tag: "Failed", error };
        }
        const receipt = outcome.success;
        logPaymentEvent({
          direction: "out",
          status: "ok",
          transactionId: transactionIdForQuote(
            "melt",
            receipt.mint,
            receipt.quoteId,
          ),
          amount: receipt.paidAmount,
          details: { ...details, lightningPreimage: receipt.preimage },
          fee: receipt.feePaid + receipt.swapFee,
          mint: receipt.mint,
          note,
          unit: "sat",
          error: null,
          contactId: null,
          method: "lightning_invoice",
          phase: "complete",
        });
        return { _tag: "Paid", receipt };
      },
    );
    return Option.getOrElse(paid, () => BUSY);
  };

  const payLightningAddress: PaymentsCommands["payLightningAddress"] = async (
    { lnAddress, amountSat, contact, comment, preview, sendsAll = false },
    options,
  ) => {
    const paymentTarget = lnAddress.trim();
    // The LUD-12 comment is the note; an invoice description stands in
    // when there is none.
    const commentNote = (comment ?? "").trim() || null;
    const current = await balances();
    if (amountSat > current.spendable) return shortfall(current, amountSat);
    if (!paymentTarget) return { _tag: "Invalid" };
    if (!Number.isFinite(amountSat) || amountSat <= 0)
      return { _tag: "InvalidAmount" };
    if (current.spendable <= 0) return { _tag: "Invalid" };
    if (!deps.isOnline()) return NETWORK_FAILURE;

    const paid = await ops.runExclusiveTask(
      async (): Promise<PayLightningAddressOutcome> => {
        let resolvedLightningAddress =
          inferLightningAddressFromLnurlTarget(paymentTarget);
        const mints = sendMints(current, amountSat);
        if (!Arr.isReadonlyArrayNonEmpty(mints))
          return { _tag: "Insufficient" };
        options?.onSending?.();

        /** One invoice for every mint, so at most one of them can pay it. */
        const payAmount = async (
          attemptedAmount: number,
          candidates: Arr.NonEmptyReadonlyArray<MintUrl>,
        ): Promise<PayLightningAddressOutcome | AddressAttemptFailure> => {
          let invoice: string;
          let successAction: LnurlPaySuccessAction | null;
          try {
            const fetched = await fetchLnurlInvoiceForTarget(
              paymentTarget,
              attemptedAmount,
              commentNote ?? undefined,
              preview,
            );
            // An open-amount target can turn into a fixed price after the user confirmed, and a fresh quote is followed within 2 %.
            if (
              preview &&
              lnurlPayFixedAmountSat(preview) === null &&
              parseBolt11AmountMsat(fetched.pr) !== attemptedAmount * 1000
            )
              throw new Error("LNURL invoice amount changed");
            if (fetched.lightningAddress)
              resolvedLightningAddress = fetched.lightningAddress;
            invoice = fetched.pr;
            successAction = fetched.successAction;
          } catch (cause) {
            const error = walletError(cause, "payRecipientNoInvoice");
            return {
              _tag: "AttemptFailed",
              error,
              network: !deps.isOnline(),
              lowerAt: isRetryablePaymentAmountFailure(error.message)
                ? candidates
                : [],
            };
          }
          const note =
            commentNote ??
            getLightningInvoicePreview(invoice)?.description ??
            null;

          const shortMints: MintUrl[] = [];
          const { outcome } = await atMints(
            candidates,
            async (mint) => {
              const attempt = await melt({ invoice, mint });
              if (meltRefusal(attempt) === "short") shortMints.push(mint);
              return attempt;
            },
            meltRefusal,
          );
          if (Result.isFailure(outcome)) {
            const { error, pending, network, refusal } = outcome.failure;
            if (pending === null)
              return {
                _tag: "AttemptFailed",
                error,
                network,
                lowerAt: refusal === null ? [] : shortMints,
              };
            logPendingMelt(
              pending,
              "lightning_address",
              {
                lightningAddress: resolvedLightningAddress,
                lightningInvoice: invoice,
              },
              contact?.id ?? null,
              note,
            );
            return { _tag: "Pending", pending };
          }

          const receipt = outcome.success;
          logPaymentEvent({
            direction: "out",
            status: "ok",
            transactionId: transactionIdForQuote(
              "melt",
              receipt.mint,
              receipt.quoteId,
            ),
            amount: receipt.paidAmount,
            details: {
              lightningAddress: resolvedLightningAddress,
              lightningInvoice: invoice,
              lightningPreimage: receipt.preimage,
              ...(successAction?.tag === "message"
                ? { lnurlSuccessMessage: successAction.message }
                : {}),
              ...(successAction?.tag === "url"
                ? {
                    lnurlSuccessUrl: successAction.url,
                    ...(successAction.description
                      ? {
                          lnurlSuccessUrlDescription: successAction.description,
                        }
                      : {}),
                  }
                : {}),
            },
            fee: receipt.feePaid + receipt.swapFee,
            mint: receipt.mint,
            note,
            unit: "sat",
            error: null,
            contactId: contact?.id ?? null,
            method: "lightning_address",
            phase: "complete",
          });
          return {
            _tag: "Paid",
            receipt,
            lightningAddress: resolvedLightningAddress,
            successAction,
          };
        };

        // The balance may have grown since the user chose to send all of it.
        const stepsDown = sendsAll && amountSat === current.spendable;
        const attempts = stepsDown
          ? buildPaymentAmountAttempts(amountSat, current.spendable)
          : [amountSat];
        const seenAttempts = new Set(attempts);
        let candidates: Arr.NonEmptyReadonlyArray<MintUrl> = mints;
        let failure: AddressAttemptFailure | null = null;
        for (const attemptedAmount of attempts) {
          const outcome = await payAmount(attemptedAmount, candidates);
          if (outcome._tag !== "AttemptFailed") return outcome;
          failure = outcome;
          const { error, lowerAt } = outcome;
          if (
            !stepsDown ||
            !deps.isOnline() ||
            !Arr.isReadonlyArrayNonEmpty(lowerAt)
          )
            break;
          candidates = lowerAt;
          for (const lower of buildPaymentFailureAmountAttempts(
            attemptedAmount,
            error.message,
          )) {
            if (seenAttempts.has(lower)) continue;
            seenAttempts.add(lower);
            attempts.push(lower);
          }
        }
        if (failure?.network) return NETWORK_FAILURE;
        return {
          _tag: "Failed",
          error: failure?.error ?? walletError(null, "payNotCompleted"),
        };
      },
    );
    return Option.getOrElse(paid, () => BUSY);
  };

  /**
   * Takes a pending send back into the balance, or learns that its recipient
   * already claimed it. `unknown` leaves it pending: they may still claim it.
   */
  const returnSend = async (
    operationId: string,
  ): Promise<"returned" | "claimed" | "unknown"> => {
    try {
      const returned =
        await linkshu.cashuTransferLifecycle.returnToWallet(operationId);
      if (Result.isSuccess(returned)) return "returned";
      if (returned.failure._tag === "TokenAlreadySpent") return "claimed";
      // A background check settled it first.
      if (returned.failure._tag === "InvalidTransferTransition") {
        const { from } = returned.failure;
        if (from === "returned") return "returned";
        return from === "done" ? "claimed" : "unknown";
      }
      // A locked token can't be taken back without its key; the mint still
      // knows whether the recipient claimed it.
      if (returned.failure._tag !== "TokenLocked") return "unknown";
      const checked = await linkshu.checkCashuTransfer(operationId);
      return Result.isSuccess(checked) && checked.success.status === "spent"
        ? "claimed"
        : "unknown";
    } catch {
      return "unknown";
    }
  };

  /** Only the confirmed outgoing message lets useTransferCleanup close this send. */
  const publishSend = async (args: {
    readonly receipt: SendReceipt;
    readonly content: string;
    readonly contactId: ContactId;
    readonly contactNpub: string;
    readonly currentNpub: string;
    readonly paymentNoticeContext?: PaymentNoticeContext | undefined;
    readonly paymentNoticeOfferId?: string | undefined;
    readonly paymentRequestNprofile?: string;
    readonly replyContext?: ReplyContext | null | undefined;
  }) => {
    const { chat } = deps;
    const { receipt } = args;
    const deliveryClientId = ClientId.make(createId());
    const publishing = await publishCashuMessagePayment({
      appendLocalNostrMessage: chat.appendLocalNostrMessage,
      batches: [
        {
          amount: receipt.amount,
          mint: receipt.mint,
          clientId: deliveryClientId,
          token: args.content,
          unit: receipt.unit,
        },
      ],
      contactId: args.contactId,
      contactNpub: args.contactNpub,
      currentNpub: args.currentNpub,
      enqueueOutbox: deps.linkstr.enqueueOutbox,
      logPayStep,
      nostrMessagesLocal: chat.latestMessages(),
      ...(args.paymentNoticeContext
        ? { paymentNoticeContext: args.paymentNoticeContext }
        : {}),
      ...(args.paymentNoticeOfferId
        ? { paymentNoticeOfferId: args.paymentNoticeOfferId }
        : {}),
      pendingMessageId: null,
      ...(args.paymentRequestNprofile
        ? { paymentRequestNprofile: args.paymentRequestNprofile }
        : {}),
      ...(args.replyContext ? { replyContext: args.replyContext } : {}),
      sendPaymentNotice: deps.linkstr.sendPaymentNotice,
      updateLocalNostrMessage: chat.updateLocalNostrMessage,
    });
    return { ...publishing, deliveryClientId };
  };

  const payContactNow = async (
    payment: ContactPayment,
    options: SendingOptions | undefined,
  ): Promise<PayContactOutcome> => {
    const {
      amountSat,
      contact,
      logCompletedOnly = false,
      memo,
      paymentNoticeContext,
      paymentNoticeOfferId,
      isPaymentAuthorized,
      replyContext,
    } = payment;
    const note = (memo ?? "").trim() || null;
    if (isPaymentAuthorized && !isPaymentAuthorized())
      return { _tag: "AuthorizationChanged" };
    const { currentNpub, currentNsec } = deps;
    if (!currentNsec || !currentNpub) return { _tag: "MissingIdentity" };

    const contactNpub = (contact.npub ?? "").trim();
    const peer = decodeNpub(contactNpub);
    if (!peer) return { _tag: "MissingContactNpub" };
    const parsedContactId = ContactId.fromUnknown(contact.id);
    if (!parsedContactId.ok) return { _tag: "InvalidContact" };
    const contactId = parsedContactId.value;
    if (!deps.isOnline()) return NETWORK_FAILURE;

    const current = await balances();
    logPayStep("start", {
      amountSat,
      cashuBalance: current.spendable,
      contactId,
    });

    const preferences = await deps.linkstr.fetchPeerPreferences(peer);
    if (Exit.isFailure(preferences)) return NETWORK_FAILURE;
    const { dmRelays, satMints } = preferences.value;
    if (!dmRelays.length) return { _tag: "MissingInbox" };
    const allowed = satMints?.flatMap((url) => {
      const mint = toMintUrl(url);
      return mint &&
        !isHiddenTestMint(mint, deps.allowTestMints) &&
        (mint.startsWith("https://") || deps.allowHttpPost)
        ? [mint]
        : [];
    });
    const mints = sendMints(current, amountSat).filter(
      (mint) =>
        !allowed || allowed.some((url) => url === normalizeMintUrl(mint)),
    );
    if (!Arr.isReadonlyArrayNonEmpty(mints)) {
      if (!allowed) return { _tag: "Insufficient" };
      if (!allowed.length) return { _tag: "NoSharedMint" };
      const plan = planPaymentRequestMint({
        amount: amountSat,
        acceptedMints: allowed,
        allowTestMints: deps.allowTestMints,
        balances: current,
        defaultMint: deps.defaultMint,
        userMints: deps.userMints(),
      });
      if (plan._tag !== "Lightning") return { _tag: "Insufficient" };
      const quote = await quoteLightning(plan, null, amountSat);
      if (quote._tag !== "Lightning")
        return quote._tag === "NetworkError"
          ? NETWORK_FAILURE
          : { _tag: "NoSharedMint" };
      const source = plan.sources.find(
        (entry) => entry.mint === quote.sourceMint,
      );
      if (!source) return { _tag: "Insufficient" };
      return {
        _tag: "PeerMintMove",
        move: {
          sourceMint: quote.sourceMint,
          targetMint: quote.targetMint,
          sourceBalance: source.amount,
          amountSat: quote.moveAmount,
          maxFromSource: quote.amount + quote.fee,
        },
      };
    }
    if (isPaymentAuthorized && !isPaymentAuthorized())
      return { _tag: "AuthorizationChanged" };
    options?.onSending?.();

    const { outcome: sent } = await atMints(
      mints,
      async (mint) => {
        logPayStep("mint-selected", { amountSat, mint });
        return linkshu
          .sendCashuToken({
            amountSat,
            memo: note,
            mint,
            produceAs: "pending",
          })
          .catch((error: unknown) => Result.fail(error));
      },
      failureRefusal,
    );
    if (Result.isFailure(sent)) {
      if (isNetworkFailure(sent.failure)) return NETWORK_FAILURE;
      return {
        _tag: "Failed",
        error: walletError(sent.failure, "payNotCompleted"),
      };
    }
    const receipt = sent.success;

    if (isPaymentAuthorized && !isPaymentAuthorized()) {
      reportAppLog({
        tag: "paymentRequest.authorizationLost",
        summary:
          "Payment authorization changed before token delivery; returning funds",
        links: { operation: receipt.operationId },
        payload: null,
      });
      await returnSend(receipt.operationId);
      return { _tag: "AuthorizationChanged" };
    }
    logPayStep("swap-ok", {
      changeAmount: receipt.changeAmount,
      feePaid: receipt.feePaid,
      mint: receipt.mint,
      sendAmount: receipt.amount,
    });

    let publishing;
    try {
      publishing = await publishSend({
        receipt,
        content: receipt.tokenText,
        contactId,
        contactNpub,
        currentNpub,
        paymentNoticeContext,
        paymentNoticeOfferId,
        replyContext,
      });
    } catch (error) {
      // The send row stays `pending`: the outbox may still deliver the
      // message, and the pending-row cleanup effect / return-to-wallet
      // cover both outcomes.
      return {
        _tag: "Failed",
        error: walletError(error, "payNotDelivered"),
        deliveryUncertain: true,
      };
    }

    if (!logCompletedOnly || !publishing.hasPendingMessages) {
      logPaymentEvent({
        amount: receipt.amount,
        contactId,
        details: {
          issuedToken: receipt.tokenText,
          deliveryClientId: publishing.deliveryClientId,
        },
        direction: "out",
        error: null,
        fee: receipt.feePaid,
        method: "cashu_chat",
        mint: receipt.mint,
        note,
        phase: "publish",
        status: "ok",
        transactionId: transactionIdForOperation(receipt.operationId),
        unit: "sat",
      });
    }
    return {
      _tag: "Sent",
      receipt,
      contactId,
      queued: true,
      publishErrors: publishing.publishErrors.map((entry) => entry.error),
    };
  };

  const payContact: PaymentsCommands["payContact"] = async (
    payment,
    options,
  ) => {
    const paid = await ops.runExclusiveTask(() =>
      payContactNow(payment, options),
    );
    return Option.getOrElse(paid, () => BUSY);
  };

  interface PricedDirect {
    /** Whether the mint can surely pay the quoted total. */
    readonly covered: boolean;
    readonly quote: QuotePaymentRequestOutcome;
  }

  /** The most paying from `plan.mint` can take, priced over the coins it holds. */
  const quoteDirect = async (
    { mint, methodFee }: Extract<PaymentRequestMintPlan, { _tag: "Direct" }>,
    amountSat: number,
    lockTo: P2pkPubkey | null,
  ): Promise<PricedDirect> => {
    const { outcome } = await atMints(
      [mint],
      () =>
        linkshu
          .quoteCashuSend({
            amountSat: amountSat + methodFee,
            lockTo,
            mint,
            produceAs: "pending",
            includeRecipientFee: true,
          })
          .catch((error: unknown) => Result.fail(error)),
      failureRefusal,
    );
    if (Result.isFailure(outcome))
      return {
        covered: false,
        quote: isNetworkFailure(outcome.failure)
          ? NETWORK_FAILURE
          : {
              _tag: "Failed",
              error: walletError(outcome.failure, "payPricingFailed"),
            },
      };
    const { maxTotal, spendable } = outcome.success;
    return {
      covered: maxTotal <= spendable,
      quote: {
        _tag: "Direct",
        amount: amountSat,
        fee: maxTotal - amountSat,
        mint,
        methodFee,
      },
    };
  };

  const quoteLightning = async (
    plan: Extract<PaymentRequestMintPlan, { _tag: "Lightning" }>,
    request: CashuPaymentRequestMessageInfo | null,
    amountSat: number,
  ): Promise<QuotePaymentRequestOutcome> => {
    const quoteFailed = (error: unknown): QuotePaymentRequestOutcome =>
      isNetworkFailure(error)
        ? NETWORK_FAILURE
        : { _tag: "Failed", error: walletError(error, "payPricingFailed") };
    let info;
    try {
      const fetched = await linkshu.fetchMintInfo(plan.targetMint);
      if (Result.isFailure(fetched)) return quoteFailed(fetched.failure);
      info = fetched.success;
    } catch (error) {
      return quoteFailed(error);
    }
    if (request?.lockTo && !info.supportsP2pk)
      return { _tag: "LockingUnsupported" };
    const moveAmount =
      amountSat + sendFeeAllowance(info.inputFeePpk, amountSat);
    let lastError: unknown = null;
    for (const source of plan.sources) {
      try {
        const estimated = await linkshu.estimateAutoswapCashu({
          sourceMint: source.mint,
          targetMint: plan.targetMint,
          amountSat: moveAmount,
          exact: true,
        });
        if (Result.isFailure(estimated)) {
          if (estimated.failure._tag !== "InsufficientFunds")
            lastError = estimated.failure;
          continue;
        }
        const { totalFromSource } = estimated.success;
        if (totalFromSource > source.amount) continue;
        return {
          _tag: "Lightning",
          amount: amountSat,
          fee: totalFromSource - amountSat,
          sourceMint: source.mint,
          targetMint: plan.targetMint,
          addsMint: plan.addsMint,
          moveAmount,
        };
      } catch (error) {
        lastError = error;
      }
    }
    return lastError === null
      ? { _tag: "Insufficient" }
      : quoteFailed(lastError);
  };

  const quoteLightningInvoice: PaymentsCommands["quoteLightningInvoice"] =
    async (invoice, entered, sourceMint) => {
      const normalized = invoice.trim();
      const { amountSat, amountless } = invoiceAmount(
        getLightningInvoicePreview(normalized),
        entered,
      );
      if (amountSat === null) return { _tag: "Invalid" };
      if (!deps.isOnline()) return NETWORK_FAILURE;
      const current = await balances(sourceMint);
      const mints = sendMints(current, amountSat);
      if (!Arr.isReadonlyArrayNonEmpty(mints)) return { _tag: "Insufficient" };
      /** What the mint can spend beyond the most the payment can cost. */
      const headroom = ({ spendable, maxTotal }: MeltCost): number =>
        spendable - maxTotal;
      const priced: MeltCost[] = [];
      const { outcome } = await atMints(
        mints,
        async (mint) => {
          const attempt = await linkshu
            .quoteCashuMelt({
              invoice: normalized,
              mint,
              ...(amountless ? { amountSat } : {}),
            })
            .catch((error: unknown) => Result.fail(error));
          if (Result.isSuccess(attempt)) priced.push(attempt.success);
          return attempt;
        },
        (outcome) =>
          Result.isSuccess(outcome)
            ? headroom(outcome.success) < 0
              ? "short"
              : null
            : failureRefusal(outcome),
      );
      if (Result.isFailure(outcome))
        return isNetworkFailure(outcome.failure)
          ? NETWORK_FAILURE
          : {
              _tag: "Failed",
              error: walletError(outcome.failure, "payPricingFailed"),
            };
      // `maxTotal` is an upper bound, so when every mint falls short of it the
      // one missing the least may still pay.
      const { maxTotal, quote } = priced.reduce(
        (best, cost) => (headroom(cost) > headroom(best) ? cost : best),
        outcome.success,
      );
      return {
        _tag: "Quoted",
        amount: quote.amount,
        fee: maxTotal - quote.amount,
        mint: quote.mint,
        quoteId: quote.quoteId,
        maxTotal,
      };
    };

  /** False also while the mint does not say, which leaves the answer to the send. */
  const lacksLocking = async (mint: MintUrl): Promise<boolean> => {
    try {
      const info = await linkshu.fetchMintInfo(mint);
      return Result.isSuccess(info) && !info.success.supportsP2pk;
    } catch {
      return false;
    }
  };

  const quotePaymentRequest: PaymentsCommands["quotePaymentRequest"] = async (
    request,
    amountSat,
    sourceMint,
  ) => {
    if (!deps.isOnline()) return NETWORK_FAILURE;
    let payable = await balances(sourceMint);
    const planMint = () =>
      planPaymentRequestMint({
        amount: amountSat,
        acceptedMints: request.mintUrls,
        mintsAdvisory: request.mintsAdvisory,
        outsideMintFee: request.outsideMintFee,
        allowTestMints: deps.allowTestMints,
        balances: payable,
        defaultMint: deps.defaultMint,
        userMints: deps.userMints(),
        sendFee: (mint, amount) =>
          sendFeeAllowance(deps.mintFeePpk(mint), amount),
        isUnreachable: deps.mintReachability.isUnreachable,
      });
    const planWithout = (mint: MintUrl) => {
      payable = {
        ...payable,
        perMint: payable.perMint.filter((entry) => entry.mint !== mint),
      };
      return planMint();
    };
    /** The first mint in the planner's order that takes the lock and covers its price; else one that may still pay. */
    const quoteDirectFrom = async (
      first: PaymentRequestMintPlan,
    ): Promise<QuotePaymentRequestOutcome> => {
      let fallback: QuotePaymentRequestOutcome | null = null;
      for (
        let plan = first;
        plan._tag === "Direct";
        plan = planWithout(plan.mint)
      ) {
        const { mint } = plan;
        if (request.lockTo !== null && (await lacksLocking(mint))) continue;
        const { covered, quote } = await quoteDirect(
          plan,
          amountSat,
          request.lockTo,
        );
        if (covered) return quote;
        if (fallback?._tag !== "Direct") fallback = quote;
        if (quote._tag === "NetworkError") break;
      }
      return fallback ?? { _tag: "LockingUnsupported" };
    };
    const plan = planMint();
    const quote: QuotePaymentRequestOutcome =
      plan._tag === "Direct"
        ? await quoteDirectFrom(plan)
        : plan._tag === "Lightning"
          ? await quoteLightning(plan, request, amountSat)
          : plan;
    reportPaymentRequestPlanned({
      requestId: request.requestId,
      amount: amountSat,
      plan: quote._tag,
      fee: "fee" in quote ? quote.fee : null,
      mint:
        quote._tag === "Direct"
          ? quote.mint
          : quote._tag === "Lightning"
            ? quote.targetMint
            : null,
      sourceMint: quote._tag === "Lightning" ? quote.sourceMint : null,
      addsMint: quote._tag === "Lightning" && quote.addsMint,
      acceptedMints: request.mintUrls,
    });
    return quote;
  };

  /** Where the payload goes: the recipient's conversation or the POST url. */
  const requestTransport = (
    request: CashuPaymentRequestMessageInfo,
    recipient: ContactRowLike | null,
  ):
    | {
        readonly _tag: "Nostr";
        readonly nprofile: string;
        readonly contactId: ContactId;
        readonly contactNpub: string;
        readonly currentNpub: string;
      }
    | { readonly _tag: "Post"; readonly url: string }
    | Extract<
        PayPaymentRequestOutcome,
        {
          readonly _tag:
            | "InsecureTransport"
            | "InvalidContact"
            | "MissingIdentity"
            | "NoTransport";
        }
      > => {
    if (recipient !== null) {
      const { currentNpub, currentNsec } = deps;
      if (!currentNsec || !currentNpub) return { _tag: "MissingIdentity" };
      const contactNpub = (recipient.npub ?? "").trim();
      const parsedContactId = ContactId.fromUnknown(recipient.id);
      if (!request.transportNprofile || !parsedContactId.ok)
        return { _tag: "InvalidContact" };
      return {
        _tag: "Nostr",
        nprofile: request.transportNprofile,
        contactId: parsedContactId.value,
        contactNpub,
        currentNpub,
      };
    }
    const url = (request.transportPostUrl ?? "").trim();
    if (!url) return { _tag: "NoTransport" };
    // An `http:` POST target exposes the bearer proofs to anyone on the
    // network path, so it is only accepted in development builds.
    return isAllowedPaymentRequestPostUrl(url, {
      allowHttp: deps.allowHttpPost,
    })
      ? { _tag: "Post", url }
      : { _tag: "InsecureTransport" };
  };

  const moveForRequest = async (
    quote: Extract<PaymentRequestQuote, { _tag: "Lightning" }>,
    request: CashuPaymentRequestMessageInfo,
  ): Promise<Result.Result<AutoswapReceipt, LocalizedError>> => {
    const report = (
      outcome: "moved" | "failed",
      receipt: AutoswapReceipt | null,
      detail: string | null,
    ) =>
      reportPaymentRequestLightningMove({
        requestId: request.requestId,
        sourceMint: quote.sourceMint,
        targetMint: quote.targetMint,
        moveAmount: quote.moveAmount,
        outcome,
        operationId: receipt?.operationId ?? null,
        feePaid: receipt?.feePaid ?? null,
        detail,
      });
    const confirmedTotal = quote.amount + quote.fee;
    try {
      const moved = await linkshu.autoswapCashu({
        sourceMint: quote.sourceMint,
        targetMint: quote.targetMint,
        amountSat: quote.moveAmount,
        maxFromSourceSat: confirmedTotal,
      });
      if (Result.isFailure(moved)) {
        const { failure } = moved;
        // linkshu reports a price above the confirmed total as a shortage of that total.
        const error =
          failure._tag === "InsufficientFunds" &&
          failure.available === confirmedTotal
            ? new LocalizedError("payCostIncreased", failure)
            : mintMoveError(failure);
        report("failed", null, error.message);
        return Result.fail(error);
      }
      report("moved", moved.success, null);
      return Result.succeed(moved.success);
    } catch (cause) {
      const error = mintMoveError(cause);
      report("failed", null, error.message);
      return Result.fail(error);
    }
  };

  const payPaymentRequest: PaymentsCommands["payPaymentRequest"] = async (
    { request, quote, recipient, replyContext, isPaymentAuthorized },
    options,
  ) => {
    const isAuthorized = () => !isPaymentAuthorized || isPaymentAuthorized();
    const transport = requestTransport(request, recipient);
    if (transport._tag !== "Nostr" && transport._tag !== "Post")
      return transport;
    if (!isAuthorized()) return { _tag: "AuthorizationChanged" };
    if (!deps.isOnline()) return NETWORK_FAILURE;
    const contactId = transport._tag === "Nostr" ? transport.contactId : null;
    const amountSat = quote.amount;
    if (transport._tag === "Nostr") {
      const peer = decodeNpub(transport.contactNpub);
      if (!peer || peer !== request.transportPubkeyHex)
        return { _tag: "InvalidContact" };
      const relays = await deps.linkstr.resolvePaymentRequestRelays(
        peer,
        transport.nprofile,
      );
      if (Exit.isFailure(relays)) return NETWORK_FAILURE;
      if (!relays.value.length) return { _tag: "MissingInbox" };
      if (!isAuthorized()) return { _tag: "AuthorizationChanged" };
    }

    const paid = await ops.runExclusiveTask(
      async (): Promise<PayPaymentRequestOutcome> => {
        if (
          request.requestId &&
          hasPendingPaymentFor(request.requestId, deps.chat.latestMessages())
        )
          return { _tag: "AlreadyQueued" };
        const earlier = request.requestId && deps.earlierPaymentOf(request);
        if (earlier) {
          const settled =
            earlier._tag === "Paid"
              ? "claimed"
              : earlier.operationId === null
                ? "unknown"
                : await returnSend(earlier.operationId);
          if (settled !== "returned")
            return {
              _tag: "Failed",
              error: new LocalizedError(
                settled === "claimed"
                  ? "invoiceAlreadyPaid"
                  : "payNotCompleted",
              ),
              movedTo: null,
            };
        }
        options?.onSending?.();
        let movedTo: string | null = null;
        const failed = (
          error: LocalizedError,
          { network = false } = {},
        ): PayPaymentRequestOutcome => {
          if (network && movedTo === null) return NETWORK_FAILURE;
          return { _tag: "Failed", error, movedTo };
        };

        let mint: MintUrl;
        let moveFee = 0;
        if (quote._tag === "Lightning") {
          const moved = await moveForRequest(quote, request);
          if (Result.isFailure(moved)) return failed(moved.failure);
          mint = moved.success.targetMint;
          moveFee = moved.success.feePaid + moved.success.swapFee;
          movedTo = mint;
        } else mint = quote.mint;

        // The quoted mint only, which a re-quote skips once it did not answer.
        const { outcome: sent } = await atMints(
          [mint],
          (mint) =>
            linkshu
              .sendCashuToken({
                amountSat:
                  quote._tag === "Direct"
                    ? amountSat + quote.methodFee
                    : amountSat,
                memo: request.description,
                mint,
                produceAs: "pending",
                lockTo: request.lockTo,
                includeRecipientFee: true,
                ...(quote._tag === "Direct"
                  ? { maxTotalSat: amountSat + quote.fee }
                  : {}),
              })
              .catch((error: unknown) => Result.fail(error)),
          failureRefusal,
        );
        if (Result.isFailure(sent)) {
          if (
            Predicate.isTagged(sent.failure, "LockingUnsupported") &&
            movedTo === null
          )
            return { _tag: "LockingUnsupported" };
          return failed(walletError(sent.failure, "payNotCompleted"), {
            network: isNetworkFailure(sent.failure),
          });
        }
        const receipt = sent.success;

        const paymentEvent = (
          phase: "publish" | "complete",
          clientId: ClientId | null,
        ): LoggedPaymentEventParams => ({
          amount: receipt.amount,
          contactId,
          details: {
            issuedToken: receipt.tokenText,
            ...(clientId ? { deliveryClientId: clientId } : {}),
            ...(request.requestId ? { requestId: request.requestId } : {}),
            ...(transport._tag === "Post" ? { postUrl: transport.url } : {}),
          },
          direction: "out",
          error: null,
          fee: moveFee + receipt.feePaid,
          method: "cashu_chat",
          mint: receipt.mint,
          note: request.description,
          phase,
          status: "ok",
          transactionId: transactionIdForOperation(receipt.operationId),
          unit: "sat",
        });

        // Stored before the proofs leave, so an app killed mid-request still
        // knows of them. A locked token goes out regardless: only its
        // recipient can use it.
        if (
          transport._tag === "Post" &&
          !(await deps.writePaymentRow(paymentEvent("publish", null))) &&
          request.lockTo === null
        ) {
          await returnSend(receipt.operationId);
          return failed(new LocalizedError("payNotCompleted"));
        }

        if (!isAuthorized()) {
          reportAppLog({
            tag: "paymentRequest.authorizationLost",
            summary:
              "Payment authorization changed before token delivery; returning funds",
            links: { operation: receipt.operationId },
            payload: null,
          });
          await returnSend(receipt.operationId);
          // The sats already moved over Lightning; the user has to learn where they are.
          if (movedTo !== null)
            return failed(new LocalizedError("payApprovalChanged"));
          return { _tag: "AuthorizationChanged" };
        }

        const reportDelivery = (
          outcome: "delivered" | "queued" | "failed" | "unconfirmed",
          detail: string | null,
        ) =>
          reportPaymentRequestDelivery({
            requestId: request.requestId,
            transport: transport._tag === "Nostr" ? "nostr" : "post",
            outcome,
            operationId: receipt.operationId,
            amount: receipt.amount,
            mint: receipt.mint,
            detail,
          });
        const payload = encodePaymentRequestPayload({
          id: request.requestId,
          memo: request.description,
          mint: receipt.mint,
          unit: receipt.unit,
          proofs: receipt.proofs,
        });

        let deliveryClientId: ClientId | null = null;
        let deliveryDetail: string | null = null;
        if (transport._tag === "Nostr") {
          try {
            const publishing = await publishSend({
              receipt,
              content: payload,
              contactId: transport.contactId,
              contactNpub: transport.contactNpub,
              currentNpub: transport.currentNpub,
              paymentRequestNprofile: transport.nprofile,
              replyContext,
            });
            if (publishing.hasPendingMessages) {
              const detail =
                publishing.publishErrors[0]?.error ?? "outbox unavailable";
              reportDelivery("failed", detail);
              await returnSend(receipt.operationId);
              return failed(new LocalizedError("payNotDelivered", detail));
            }
            deliveryClientId = publishing.deliveryClientId;
          } catch (cause) {
            // The send stays pending; return-to-wallet takes it back.
            const error = walletError(cause, "payNotDelivered");
            reportDelivery("failed", error.message);
            return failed(error);
          }
        } else {
          const delivery = await postPaymentRequestPayload({
            url: transport.url,
            payload: {
              id: request.requestId,
              memo: request.description,
              mint: receipt.mint,
              unit: receipt.unit,
              proofs: receipt.proofs,
            },
            allowHttp: deps.allowHttpPost,
          });
          if (delivery._tag !== "Delivered") {
            deliveryDetail = describePostFailure(delivery);
            // The recipient may hold the proofs despite the missing answer;
            // the mint knows whether they claimed them.
            const settled = await returnSend(receipt.operationId);
            if (settled === "returned") {
              reportDelivery("failed", deliveryDetail);
              return failed(
                new LocalizedError("payNotDelivered", deliveryDetail),
                {
                  network: delivery._tag === "NetworkError" || !deps.isOnline(),
                },
              );
            }
            if (settled === "unknown") {
              reportDelivery("unconfirmed", deliveryDetail);
              return {
                _tag: "Failed",
                error: new LocalizedError("payNotCompleted", deliveryDetail),
                movedTo: null,
              };
            }
          } else {
            await linkshu.cashuTransferLifecycle.forget(receipt.operationId);
            reportCashuSendForgotten({
              mint: receipt.mint,
              reason: "payment-request-posted",
              operationId: receipt.operationId,
            });
          }
        }
        const queued = deliveryClientId !== null;
        reportDelivery(queued ? "queued" : "delivered", deliveryDetail);
        logPaymentEvent(
          paymentEvent(queued ? "publish" : "complete", deliveryClientId),
        );
        return { _tag: "Paid", receipt, contactId, queued };
      },
    );
    return Option.getOrElse(paid, () => BUSY);
  };

  return {
    fundsFor,
    payContact,
    payLightningAddress,
    payLightningInvoice,
    quoteLightningInvoice,
    payPaymentRequest,
    quotePaymentRequest,
  };
};

/**
 * Payments over the current linkshu runtime and the wallet queue; each
 * resolves with its own outcome, and nothing a screen does interrupts one.
 */
export const paymentsCommandsAtom = Atom.readable((get) =>
  AsyncResult.map(
    AsyncResult.all({
      chat: get(chatWritesAtom),
      linkshu: get(linkshuCommandsAtom),
      paymentLog: get(paymentLogAtom),
    }),
    ({ chat, linkshu, paymentLog }) =>
      makePaymentsCommands({
        allowHttpPost: get(platformAtom).config.isDev,
        allowTestMints: get(allowTestMintsAtom),
        chat,
        currentNpub: get(currentNpubAtom),
        currentNsec: get(currentNsecAtom),
        defaultMint: get(defaultMintAtom),
        isOnline: get(platformAtom).lifecycle.isOnline,
        linkshu,
        linkstr: linkstrCommands(get.registry),
        logPaymentEvent: paymentLog.logPaymentEvent,
        lnurlProxyOrigin: get(platformAtom).config.lnurlProxyOrigin,
        mintFeePpk: (mint) =>
          getMintFeePpk(
            get.registry.get(mintInfoByUrlAtom).get(normalizeMintUrl(mint))
              ?.feesJson,
          ),
        mintReachability: get(mintReachabilityAtom),
        ops: get(walletOpsAtom),
        writePaymentRow: paymentLog.writePaymentRow,
        earlierPaymentOf: (request) => {
          const records = get.registry.get(transactionRecordsAtom);
          const operations = get.registry.get(walletOperationsAtom);
          return get.registry.get(historyLoadedAtom)
            ? earlierPaymentOf(request, records, operations)
            : { _tag: "Unconfirmed", operationId: null };
        },
        // Read when a request is planned, so mint list changes do not rebuild the commands.
        userMints: () => get.registry.get(trustedMintsAtom),
      }),
  ),
);
