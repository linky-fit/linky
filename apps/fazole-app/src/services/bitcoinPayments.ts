import {
  Amount,
  parseMintUrl,
  Topup,
  TopupDraft,
  type TopupError,
  type TopupHandle,
  type TopupQuote,
  type TopupReceipt,
} from "@linky-fit/linkshu";
import type { LiveSource } from "@linky-fit/linksync/react";
import { Effect, Exit, Result, Scope } from "effect";
import {
  buildCashuRequest,
  czkToSats,
  minimumBitcoinSats,
  minimumCzkFor,
  paymentNamedBy,
  paymentNote,
  readIncomingCashu,
  type CzkAmount,
  type IncomingCashu,
  type MintedPayment,
} from "../domain";
import type { Ledger } from "../storage/ledger";
import type { InboxHandler, Nostr } from "./nostr";
import { exclusive, serialQueue } from "./serial";
import type { Wallet } from "./wallet";
import { isTransientReceiveError } from "./wallet";

/**
 * Why a payment could not get its Bitcoin leg: a missing rate or mint is
 * worth a retry, an amount below what the mint's fees allow is not.
 */
export type BitcoinRequestFailure =
  | { readonly reason: "rate-unavailable" | "mint-unreachable" }
  | { readonly reason: "below-minimum"; readonly minimumCzk: CzkAmount };

/**
 * Takes Bitcoin payments: a Lightning quote and a Cashu request per payment,
 * settled by whichever the customer pays first. Sats that arrive for a
 * payment already paid are recorded as a receipt, a token that pays no
 * payment as a direct transfer.
 */
export interface BitcoinPayments {
  /**
   * Gives a payment its Bitcoin leg unless it has one: the CZK amount in
   * sats at the current rate, a NUT-20 locked mint quote and a NUT-18
   * request to this account, stored on the payment. A leg whose quote expired gets a fresh one.
   */
  readonly request: (
    paymentId: string,
  ) => Promise<BitcoinRequestFailure | null>;
  /** Loads the rate and the mint ahead of a payment, so its request waits only for the quote. */
  readonly warmUp: () => Promise<void>;
  /** Payments whose sats arrived and whose record still waits, such as for the first sync. */
  readonly minted: LiveSource<ReadonlySet<MintedPayment>>;
  /** Watches every pending quote, also after a reload; call when the store is hydrated. */
  readonly resume: () => Promise<void>;
  /** Stops watching quotes; the persisted quotes resume on the next start. */
  readonly stop: () => Promise<void>;
}

const RESUME_DELAY_MS = 30_000;

/** A receive and the sats it put into the wallet. */
interface CashuReceive {
  readonly operationId: string;
  readonly sats: number;
}

export const createBitcoinPayments = ({
  ledger,
  nostr,
  wallet,
  czkPerBtc,
  mintUrl,
  shopName,
  whenHydrated,
}: {
  readonly ledger: Ledger;
  readonly nostr: Nostr;
  readonly wallet: Wallet;
  readonly czkPerBtc: () => Promise<number | null>;
  /** The mint new requests are payable at, as set when the request starts. */
  readonly mintUrl: () => Promise<string>;
  /** The invoice description, where the mint allows one. */
  readonly shopName: () => Promise<string | null>;
  /** Resolves once background writes may run. */
  readonly whenHydrated: () => Promise<void>;
}): BitcoinPayments => {
  const { runtime, lockingKey } = wallet;
  const mintedPayments = new Set<MintedPayment>();
  const mintedListeners = new Set<() => void>();
  const mintedChanged = () => mintedListeners.forEach((listener) => listener());
  // Topup polling runs in this scope; closing it stops every poll, and the
  // persisted quotes resume in the next scope.
  let scope = Effect.runSync(Scope.make());
  const serially = serialQueue("bitcoin payments");
  // Settling one leg reads what the other one wrote.
  const settling = exclusive();

  /** Mints pick their quote ids themselves, so one names a payment only together with its mint. */
  const paymentWithQuote = async ({
    mint,
    quoteId,
  }: Pick<TopupQuote, "mint" | "quoteId">) =>
    (await ledger.records()).payments.find(
      ({ bitcoin }) => bitcoin?.quoteId === quoteId && bitcoin.mintUrl === mint,
    ) ?? null;

  /** Pays the quote's payment, or records the minted sats when another leg paid it first or no payment asks for them. */
  const recordMinted = async (minted: TopupReceipt) => {
    const payment = await paymentWithQuote(minted);
    if (payment && (await ledger.completePayment(payment, "lightning"))) return;
    // This quote paid it in an earlier session.
    if (payment?.status === "paid" && payment.method === "lightning") return;
    await ledger.recordReceipt({
      operationId: minted.operationId,
      method: "lightning",
      sats: minted.amount,
      paymentId: payment?.id ?? null,
    });
  };

  const settleTopup = async (
    quote: TopupQuote,
    outcome: Result.Result<TopupReceipt, TopupError>,
    paymentId: MintedPayment["paymentId"],
  ) => {
    if (Result.isSuccess(outcome)) {
      const shown = { paymentId, quoteId: quote.quoteId, mintUrl: quote.mint };
      mintedPayments.add(shown);
      mintedChanged();
      await whenHydrated();
      await settling(() => recordMinted(outcome.success));
      // From here the stored row decides. A failed write never gets here: the row is still pending and the sats are in.
      mintedPayments.delete(shown);
      mintedChanged();
      return;
    }
    await whenHydrated();
    switch (outcome.failure._tag) {
      case "QuoteExpired":
        await settling(async () => {
          const payment = await paymentWithQuote(quote);
          if (payment?.status === "pending") {
            await ledger.clearLightningQuote(payment);
          }
        });
        return;
      case "MintUnreachable":
      case "CounterLockTimeout":
        scheduleResume();
        return;
      case "MintRejected":
      case "QuoteAlreadyIssued":
        console.warn("[fazole] mint rejected a payment quote", outcome.failure);
        return;
    }
  };

  /** `paymentId` is the payment the quote was created for, unknown for a resumed quote. */
  const watch = (
    handle: TopupHandle,
    paymentId: MintedPayment["paymentId"] = null,
  ) => {
    runtime.runPromise(Effect.result(handle.result)).then(
      (outcome) => settleTopup(handle.quote, outcome, paymentId),
      // Interrupted by a resume or a stop; the next resume watches the quote again.
      () => undefined,
    );
  };

  const resume = () =>
    serially(async () => {
      await Effect.runPromise(Scope.close(scope, Exit.void));
      scope = Effect.runSync(Scope.make());
      const handles = await runtime.runPromise(
        Scope.provide(
          Effect.flatMap(Topup, (topup) => topup.resumePending({ lockingKey })),
          scope,
        ),
      );
      handles.forEach((handle) => watch(handle));
    }).then(() => undefined);

  let resumeTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleResume = () => {
    if (resumeTimer !== null) return;
    resumeTimer = setTimeout(() => {
      resumeTimer = null;
      void resume();
    }, RESUME_DELAY_MS);
  };

  const startRequest = async (
    paymentId: string,
  ): Promise<BitcoinRequestFailure | null> => {
    // The caller's row may predate a request that just landed.
    const payment = await ledger.payment(paymentId);
    if (payment === null || payment.bitcoin?.quoteId) return null;
    const rate = await czkPerBtc();
    if (rate === null) return { reason: "rate-unavailable" };
    const mint = parseMintUrl(await mintUrl());
    if (mint === null) return { reason: "mint-unreachable" };
    const sats = czkToSats(payment.amountCzk, rate);
    const minimum = minimumBitcoinSats(await wallet.inputFeePpk(mint));
    if (sats < minimum) {
      return {
        reason: "below-minimum",
        minimumCzk: minimumCzkFor(minimum, rate),
      };
    }
    const description = await shopName();
    // Serial with `resume`, which replaces the scope the topup runs in.
    const started = await serially(async () => {
      const topup = await runtime.runPromise(
        Effect.result(
          Scope.provide(
            Effect.flatMap(Topup, (topups) =>
              topups.start(
                new TopupDraft({
                  mint,
                  amount: Amount.make(sats),
                  ...(description ? { description } : {}),
                }),
                { lockingKey },
              ),
            ),
            scope,
          ),
        ),
      );
      if (Result.isFailure(topup)) return topup;
      const { quote } = topup.success;
      await settling(async () => {
        // A token may have paid it while the quote was being created.
        const current = await ledger.payment(payment.id);
        if (current === null || current.status === "paid") return;
        await ledger.attachBitcoinLeg(current, {
          sats,
          czkPerBtc: rate,
          mintUrl: mint,
          quoteId: quote.quoteId,
          invoice: quote.invoice,
          paymentRequest: buildCashuRequest({
            sats,
            mintUrl: mint,
            deviceNprofile: nostr.nprofile,
            paymentId: payment.id,
          }),
        });
      });
      return topup;
    });
    if (started === undefined) return { reason: "mint-unreachable" };
    if (Result.isFailure(started)) {
      console.warn("[fazole] payment quote failed", started.failure._tag);
      return { reason: "mint-unreachable" };
    }
    watch(started.success, payment.id);
    return null;
  };

  const requests = new Map<string, Promise<BitcoinRequestFailure | null>>();

  /** Receives the text; the receive holding its sats, `null` when they are not there or already recorded. */
  const unrecordedReceiveOf = async (
    text: string,
    incoming: IncomingCashu,
  ): Promise<CashuReceive | null> => {
    const received = await wallet.receive(text);
    if (Result.isSuccess(received)) {
      return {
        operationId: received.success.operationId,
        sats: received.success.amount,
      };
    }
    // Unacknowledged, so the next session receives it again.
    if (isTransientReceiveError(received.failure)) throw received.failure;
    if (received.failure._tag !== "TokenAlreadyKnown") return null;
    // A replay, such as after a reload between receiving and recording; its net amount is gone, so the face value stands in.
    const { operationId } = received.failure;
    return operationId !== null &&
      !(await ledger.hasReceipt(operationId)) &&
      (await wallet.isReceived(operationId))
      ? { operationId, sats: incoming.amount }
      : null;
  };

  /**
   * Receives a token and records what it put into the wallet: a NUT-18
   * payload pays the payment its request id names, also a cancelled one,
   * once the sats it brought in cover what that request asks, and is
   * recorded as paying it again when it is already paid. Anything else,
   * such as a bare token from a Linky chat, is a direct transfer from its
   * sender, with the note they wrote.
   */
  const receiveChatToken: InboxHandler = async (event) => {
    if (event._tag !== "ChatMessageReceived" || event.editOf !== null) return;
    const text =
      event.body._tag === "TokenBody"
        ? event.body.token
        : event.body._tag === "TextBody"
          ? event.body.text
          : null;
    const incoming = text === null ? null : readIncomingCashu(text);
    if (text === null || incoming === null) return;
    await whenHydrated();
    const received = await unrecordedReceiveOf(text, incoming);
    if (received === null) return;
    await settling(async () => {
      const { payments } = await ledger.records();
      const paidBefore = payments.find(
        (payment) => payment.cashuReceive?.operationId === received.operationId,
      );
      if (paidBefore) return;
      const named = paymentNamedBy(incoming, payments);
      if (
        named?.bitcoin &&
        received.sats >= named.bitcoin.sats &&
        (await ledger.completePayment(named, {
          cashuReceive: received,
          payerPubkey: event.from,
        }))
      ) {
        return;
      }
      if (named?.status === "paid") {
        await ledger.recordReceipt({
          operationId: received.operationId,
          method: "cashu",
          sats: received.sats,
          paymentId: named.id,
        });
        return;
      }
      await ledger.recordDirectTransfer({
        operationId: received.operationId,
        sats: received.sats,
        czkPerBtc: await czkPerBtc(),
        mintUrl: incoming.mint,
        payerPubkey: event.from,
        note: paymentNote(incoming.memo),
      });
    });
  };

  nostr.onInboxEvent(receiveChatToken);

  return {
    request: (paymentId) => {
      const inflight = requests.get(paymentId);
      if (inflight) return inflight;
      const request = startRequest(paymentId).finally(() =>
        requests.delete(paymentId),
      );
      requests.set(paymentId, request);
      return request;
    },
    warmUp: async () => {
      const mint = parseMintUrl(await mintUrl());
      // Both cache what they load: the rate for ten minutes, the mint for the runtime.
      await Promise.all([czkPerBtc(), mint && wallet.inputFeePpk(mint)]);
    },
    minted: {
      all: Effect.sync(() => mintedPayments),
      subscribe: (listener) => {
        mintedListeners.add(listener);
        return () => mintedListeners.delete(listener);
      },
    },
    resume,
    stop: async () => {
      if (resumeTimer !== null) clearTimeout(resumeTimer);
      resumeTimer = null;
      await Effect.runPromise(Scope.close(scope, Exit.void));
    },
  };
};
