import type { MintProofsConfig } from "@cashu/cashu-ts";
import { getPubKeyFromPrivKey } from "@cashu/cashu-ts";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import {
  Context,
  Duration,
  Effect,
  Fiber,
  Layer,
  Result,
  Schedule,
} from "effect";
import type { Scope } from "effect";
import {
  MintRejected,
  QuoteAlreadyIssued,
  QuoteExpired,
  QuoteInProgress,
} from "../domain/errors";
import type { MintUnreachable } from "../domain/errors";
import { UnixSeconds } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import { makeHeldQuotes } from "../internal/heldQuotes";
import { inspectOperationWith, redactReceipt } from "../internal/operations";
import {
  checkMintQuote,
  claimMintQuote,
  QUOTE_ISSUED,
  QUOTE_UNPAID,
  QuoteIssuedElsewhere,
  UnpaidMintQuote,
} from "../internal/quoteClaim";
import { decodeMintQuote, emitQuoteState } from "../internal/quotes";
import { nowSeconds } from "../internal/time";
import { sat } from "../internal/units";
import type {
  QuoteClaimContext,
  QuoteClaimError,
} from "../internal/quoteClaim";
import {
  boundKeysetId,
  classifyMintError,
  WalletInstances,
} from "../mint/internal/WalletInstances";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import { KeyValueStore } from "../ports/KeyValueStore";
import { OperationStore } from "../ports/OperationStore";
import { ProofStore } from "../ports/ProofStore";
import { TopupQuote, TopupReceipt } from "./domain";
import type {
  PaidQuoteDraft,
  QuoteLockingKey,
  TopupAdoptError,
  TopupDraft,
  TopupError,
  TopupHandle,
  TopupLockingOptions,
} from "./domain";
import {
  awaitMintQuoteSettled,
  supportsMintQuoteSubscription,
} from "../internal/quoteSubscription";
import { topupRecords } from "./internal/topupRecords";
import type { PendingTopup } from "./internal/topupRecords";

/** Bolt11 mint quotes settle in seconds. */
const POLL_INTERVAL = Duration.seconds(5);

/**
 * A payer looks at an invoice for minutes at most; most quotes are never paid,
 * so an older one is polled only as a fallback for a blocked NUT-17 socket.
 */
const pollIntervalFor = (ageSeconds: number): Duration.Duration =>
  ageSeconds < 5 * 60
    ? POLL_INTERVAL
    : ageSeconds < 60 * 60
      ? Duration.minutes(1)
      : Duration.minutes(5);
/** Transient poll failures are expected offline; a run of them is not. */
const MAX_CONSECUTIVE_POLL_FAILURES = 10;
/** Further claims, a poll interval apart, of a quote another device minted. */
const SYNC_WAIT_CLAIMS = 6;

const quoteOf = (pending: PendingTopup): TopupQuote =>
  new TopupQuote({
    quoteId: pending.quoteId,
    mint: pending.mint,
    amount: pending.amount,
    invoice: pending.invoice,
    expiresAt: pending.expiresAt,
    locked: pending.locked,
  });

const supportsLockedMintQuotes = (wallet: LoadedWallet): boolean => {
  try {
    return wallet.getMintInfo().isSupported(20).supported;
  } catch {
    return false;
  }
};

/** The compressed secp256k1 pubkey a NUT-20 quote is locked to. */
const lockingPubkeyOf = (lockingKey: QuoteLockingKey): string =>
  bytesToHex(getPubKeyFromPrivKey(hexToBytes(lockingKey)));

/**
 * A locked quote can only be minted with its key, so a record missing it is
 * rejected before any slot is reserved and stays pending for a resume that
 * brings the key.
 */
const mintConfigFor = (
  pending: PendingTopup,
  options: TopupLockingOptions,
): Effect.Effect<MintProofsConfig | undefined, MintRejected> => {
  if (!pending.locked) return Effect.succeed(undefined);
  if (options.lockingKey === undefined) {
    return Effect.fail(
      new MintRejected({
        mint: pending.mint,
        code: null,
        detail: "quote is locked to a key this wallet was not given",
      }),
    );
  }
  return Effect.succeed({ privkey: options.lockingKey });
};

/**
 * Self-recovering Lightning topup. `start` creates a mint quote, persists it
 * as a pending `topup` operation, and polls until it is claimable; minting
 * recovers counter collisions (including reclaiming already-signed outputs
 * via NUT-09) and records the reserved counter slots durably before the
 * outputs are derived, so a crash at any stage resumes without losing funds
 * or re-deriving over a burned slot. The proofs are stored before the
 * record closes, so the funds are never outside the store. `adopt` feeds the
 * same claim a quote some other party created and paid on the owner's
 * behalf.
 */
export class Topup extends Context.Service<Topup>()("linkshu/Topup", {
  make: Effect.gen(function* () {
    const kv = yield* KeyValueStore;
    const proofStore = yield* ProofStore;
    const operationStore = yield* OperationStore;
    const instances = yield* WalletInstances;
    const inspector = yield* Inspector.orNoop;
    const records = topupRecords({ kv, operationStore, inspector });
    /** Quotes a watcher or an `adopt` of this runtime works on: one at a time. */
    const watched = makeHeldQuotes();

    /**
     * Polls until the mint reports the invoice settled, slower as the quote
     * ages (`pollIntervalFor`). Transient failures keep the poll alive — a
     * topup must survive going offline, and a rejection without a NUT code may
     * be one too, such as a rate limit — while a definitive rejection
     * (an unknown quote) ends it immediately. Expiry needs the mint's own
     * UNPAID answer: declaring it on the deadline alone would drop the record
     * for a quote that was paid while unreachable.
     */
    const pollUntilSettled = (
      wallet: LoadedWallet,
      pending: PendingTopup,
    ): Effect.Effect<void, MintUnreachable | MintRejected | QuoteExpired> =>
      Effect.gen(function* () {
        let lastState: string | null = null;
        let consecutiveFailures = 0;
        for (;;) {
          const askedAt = yield* nowSeconds;
          const outcome = yield* Effect.result(checkMintQuote(wallet, pending));
          if (Result.isFailure(outcome)) {
            const error = outcome.failure;
            consecutiveFailures += 1;
            if (
              (error._tag === "MintRejected" && error.code !== null) ||
              consecutiveFailures >= MAX_CONSECUTIVE_POLL_FAILURES
            ) {
              return yield* Effect.fail(error);
            }
          } else {
            consecutiveFailures = 0;
            const state = outcome.success.state;
            if (state !== lastState) {
              lastState = state;
              emitQuoteState(inspector, "topup", pending, state);
            }
            // PAID and ISSUED both mean the invoice settled; the mint step
            // decides between minting and reclaiming.
            if (state !== QUOTE_UNPAID) return;
            // An answer asked for earlier may predate a payment.
            if (askedAt > records.deadlineOf(pending)) {
              return yield* new QuoteExpired({
                quoteId: pending.quoteId,
                mint: pending.mint,
              });
            }
          }
          const age = (yield* nowSeconds) - pending.createdAt;
          yield* Effect.sleep(pollIntervalFor(age));
        }
      });

    /**
     * NUT-17 shortens the wait for settlement. Polling never stops because a
     * proxy or CSP may block websockets even when the mint supports them.
     */
    const awaitSettled = (
      wallet: LoadedWallet,
      pending: PendingTopup,
    ): Effect.Effect<void, MintUnreachable | MintRejected | QuoteExpired> => {
      if (!supportsMintQuoteSubscription(wallet, pending.unit)) {
        return pollUntilSettled(wallet, pending);
      }
      const subscribed = awaitMintQuoteSettled(wallet, pending).pipe(
        Effect.map((quote) => {
          emitQuoteState(
            inspector,
            "topup",
            pending,
            quote.state,
            "subscription",
          );
        }),
        // The subscription retries its socket forever; if it ever gives up,
        // it falls silent and the poll decides.
        Effect.catch(() => Effect.never),
      );
      return Effect.raceFirst(pollUntilSettled(wallet, pending), subscribed);
    };

    const claimContext = (
      wallet: LoadedWallet,
      mintConfig: MintProofsConfig | undefined,
    ): QuoteClaimContext<PendingTopup> => ({
      kv,
      inspector,
      proofStore,
      operationStore,
      wallet,
      reason: "topup",
      mintConfig,
      records,
    });

    /** The shared claim, wearing topup's receipt. */
    const mintUnderLock = (
      wallet: LoadedWallet,
      pending: PendingTopup,
      mintConfig: MintProofsConfig | undefined,
    ): Effect.Effect<TopupReceipt, QuoteClaimError | QuoteAlreadyIssued> =>
      claimMintQuote(claimContext(wallet, mintConfig), pending).pipe(
        Effect.map(
          (claimed) =>
            new TopupReceipt({
              operationId: claimed.operationId,
              tokenText: claimed.tokenText,
              mint: pending.mint,
              amount: claimed.amount,
              quoteId: pending.quoteId,
            }),
        ),
        Effect.catchIf(
          (error) => error instanceof QuoteIssuedElsewhere,
          () =>
            new QuoteAlreadyIssued({
              quoteId: pending.quoteId,
              mint: pending.mint,
            }),
        ),
      );

    const complete = (
      pending: PendingTopup,
      options: TopupLockingOptions,
    ): Effect.Effect<TopupReceipt, TopupError> =>
      Effect.gen(function* () {
        const mintConfig = yield* mintConfigFor(pending, options);
        const wallet = yield* instances.get(pending.mint, pending.unit);
        for (;;) {
          yield* awaitSettled(wallet, pending);
          const outcome = yield* Effect.result(
            mintUnderLock(wallet, pending, mintConfig).pipe(
              // The device that minted it may take a moment to sync.
              Effect.retry({
                while: (error) => error._tag === "QuoteAlreadyIssued",
                times: SYNC_WAIT_CLAIMS,
                schedule: Schedule.spaced(POLL_INTERVAL),
              }),
            ),
          );
          if (Result.isSuccess(outcome)) return outcome.success;
          if (!(outcome.failure instanceof UnpaidMintQuote)) {
            return yield* Effect.fail(outcome.failure);
          }
          emitQuoteState(inspector, "topup", pending, QUOTE_UNPAID);
          yield* Effect.sleep(POLL_INTERVAL);
        }
      }).pipe(
        Effect.tapError((error) =>
          error._tag === "QuoteExpired"
            ? Effect.flatMap(records.latest(pending), ({ record, ownSlot }) =>
                // An expired quote that never reserved slots was never paid.
                record.counter === null && ownSlot === null
                  ? records.settle(pending, "failed")
                  : Effect.void,
              )
            : Effect.void,
        ),
        inspectOperationWith(
          inspector,
          "topup.complete",
          {
            mint: pending.mint,
            quoteId: pending.quoteId,
            amount: pending.amount,
          },
          redactReceipt,
        ),
      );

    /**
     * Forks the watcher of a quote held in `watched`; its end releases the
     * quote. Polling runs in the scope, not in `result`: the topup completes
     * itself even when nobody awaits the handle, and closing the scope stops
     * it while the persisted record keeps the quote claimable.
     */
    const watch = (
      pending: PendingTopup,
      options: TopupLockingOptions,
    ): Effect.Effect<TopupHandle, never, Scope.Scope> =>
      Effect.map(
        // Started at once so its release is installed before an interrupt can
        // land; the yield lets a closed scope interrupt it before any work.
        Effect.forkScoped(
          Effect.ensuring(
            Effect.andThen(Effect.yieldNow, complete(pending, options)),
            watched.release(pending),
          ),
          { startImmediately: true },
        ),
        (fiber) => ({ quote: quoteOf(pending), result: Fiber.join(fiber) }),
      );

    /**
     * The record is persisted before the handle exists, so the invoice the
     * caller can act on is always one the package can finish or resume.
     * With a locking key the quote is locked to its pubkey (NUT-20) where
     * the mint supports it, so the quote id alone cannot mint it.
     */
    const start = (
      draft: TopupDraft,
      options: TopupLockingOptions = {},
    ): Effect.Effect<
      TopupHandle,
      MintUnreachable | MintRejected,
      Scope.Scope
    > =>
      Effect.gen(function* () {
        const wallet = yield* instances.get(draft.mint, sat);
        const keysetId = yield* boundKeysetId(draft.mint, wallet);
        // cashu-ts rejects a description the mint does not advertise
        // (NUT-04); the quote is still worth creating without it.
        const description =
          draft.description !== undefined &&
          wallet.getMintInfo().supportsNut04Description("bolt11", sat)
            ? draft.description
            : undefined;
        const lockingPubkey =
          options.lockingKey !== undefined && supportsLockedMintQuotes(wallet)
            ? lockingPubkeyOf(options.lockingKey)
            : null;
        const raw = yield* Effect.tryPromise({
          try: () =>
            lockingPubkey === null
              ? wallet.createMintQuoteBolt11(draft.amount, description)
              : wallet.createLockedMintQuote(
                  draft.amount,
                  lockingPubkey,
                  description,
                ),
          catch: (error) => classifyMintError(draft.mint, error),
        });
        const quote = yield* decodeMintQuote(draft.mint, raw);
        const createdAt = UnixSeconds.make(yield* nowSeconds);
        const held = { mint: draft.mint, quoteId: quote.quoteId };
        // Held before the record lands, so no resume that reads it watches it too.
        return yield* Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            watched.hold(held);
            const pending = yield* restore(
              records.create({
                quoteId: quote.quoteId,
                mint: draft.mint,
                unit: sat,
                keysetId,
                amount: draft.amount,
                invoice: quote.invoice,
                expiresAt: quote.expiresAt,
                createdAt,
                counter: null,
                locked: lockingPubkey !== null,
              }),
            ).pipe(Effect.onError(() => watched.release(held)));
            emitQuoteState(inspector, "topup", pending, quote.state);
            return yield* watch(pending, options);
          }),
        );
      }).pipe(
        inspectOperationWith(
          inspector,
          "topup.start",
          { mint: draft.mint, amount: draft.amount },
          (handle) => ({
            quoteId: handle.quote.quoteId,
            mint: handle.quote.mint,
            amount: handle.quote.amount,
            expiresAt: handle.quote.expiresAt,
            locked: handle.quote.locked,
          }),
        ),
      );

    const adoptHeld = (
      draft: PaidQuoteDraft,
      options: TopupLockingOptions,
    ): Effect.Effect<TopupReceipt, TopupAdoptError> =>
      Effect.gen(function* () {
        const wallet = yield* instances.get(draft.mint, sat);
        const existing = yield* records.read(draft.mint, draft.quoteId);
        if (existing !== null) {
          const mintConfig = yield* mintConfigFor(existing, options);
          return yield* mintUnderLock(wallet, existing, mintConfig);
        }
        const keysetId = yield* boundKeysetId(draft.mint, wallet);
        const draftRecord = {
          quoteId: draft.quoteId,
          mint: draft.mint,
          unit: sat,
          keysetId,
          amount: draft.amount,
          invoice: draft.invoice,
          expiresAt: draft.expiresAt,
          createdAt: UnixSeconds.make(yield* nowSeconds),
          counter: null,
          locked: draft.locked,
        };
        if (draft.locked && options.lockingKey === undefined) {
          return yield* new MintRejected({
            mint: draft.mint,
            code: null,
            detail: "quote is locked to a key this wallet was not given",
          });
        }
        const quote = yield* checkMintQuote(wallet, draftRecord);
        emitQuoteState(inspector, "topup", draftRecord, quote.state);
        if (quote.state === QUOTE_ISSUED) {
          return yield* new QuoteAlreadyIssued({
            quoteId: draft.quoteId,
            mint: draft.mint,
          });
        }
        if (quote.state === QUOTE_UNPAID) {
          return yield* new MintRejected({
            mint: draft.mint,
            code: null,
            detail: "mint reports the adopted quote as unpaid",
          });
        }
        // Another device may have adopted it since the read above.
        const found = yield* records.find(draft.mint, draft.quoteId);
        if (found?.status === "done") {
          return yield* new QuoteAlreadyIssued({
            quoteId: draft.quoteId,
            mint: draft.mint,
          });
        }
        const pending =
          found?.status === "pending"
            ? found.record
            : yield* records.create(draftRecord);
        const mintConfig = yield* mintConfigFor(pending, options);
        return yield* mintUnderLock(wallet, pending, mintConfig);
      });

    /**
     * Mints a quote someone else created and paid for this wallet. The
     * caller vouches that the invoice settled, so there is no poll: the mint
     * is asked once, and a quote it already issued belongs to whichever
     * wallet minted it — unless a record of ours proves the attempt was
     * ours, in which case the claim's reclaim path takes over as usual. A
     * quote another call of this runtime holds is left to it.
     */
    const adopt = (
      draft: PaidQuoteDraft,
      options: TopupLockingOptions = {},
    ): Effect.Effect<TopupReceipt, TopupAdoptError> =>
      watched
        .holding(
          draft,
          adoptHeld(draft, options),
          Effect.fail(
            new QuoteInProgress({ quoteId: draft.quoteId, mint: draft.mint }),
          ),
        )
        .pipe(
          inspectOperationWith(
            inspector,
            "topup.adopt",
            {
              mint: draft.mint,
              quoteId: draft.quoteId,
              amount: draft.amount,
              locked: draft.locked,
            },
            redactReceipt,
          ),
        );

    /**
     * Every record without a watcher gets one — even one past its deadline.
     * Only the mint's own answer may retire a record (confirmed UNPAID →
     * expired, PAID/ISSUED → minted or reclaimed); a local clock check could
     * prune a quote that was paid right before the crash.
     */
    const resumePending = (
      options: TopupLockingOptions = {},
    ): Effect.Effect<ReadonlyArray<TopupHandle>, never, Scope.Scope> =>
      Effect.uninterruptible(
        Effect.flatMap(watched.holdPending(records), (pending) =>
          Effect.forEach(pending, (record) => watch(record, options)),
        ),
      ).pipe(
        inspectOperationWith(
          inspector,
          "topup.resumePending",
          {},
          (handles) => ({
            resumed: handles.map((handle) => handle.quote.quoteId),
          }),
        ),
      );

    return { start, adopt, resumePending } as const;
  }),
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(WalletInstances.layer),
  );
}
