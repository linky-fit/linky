import type {
  MintProofsConfig,
  MintQuoteBolt11Response,
  Proof as CashuProof,
} from "@cashu/cashu-ts";
import { Effect, Result } from "effect";
import { MintRejected } from "../domain/errors";
import type { CounterLockTimeout, MintUnreachable } from "../domain/errors";
import type {
  Amount,
  CurrencyUnit,
  KeysetId,
  OperationId,
  TokenText,
} from "../domain/primitives";
import type { InspectorService } from "../inspector/Inspector";
import {
  classifyMintError,
  type LoadedWallet,
} from "../mint/internal/WalletInstances";
import type { KeyValueStoreService } from "../ports/KeyValueStore";
import type { OperationStoreService } from "../ports/OperationStore";
import type { ProofStoreService } from "../ports/ProofStore";
import {
  encodeCashuProofs,
  toDomainProofs,
} from "../token/internal/cashuProofs";
import { recoverFromCollision } from "./collisionRecovery";
import {
  advanceCounterTo,
  nextCounter,
  QUOTE_OUTPUT_BLOCK,
  withCounterLock,
} from "./counters";
import type { CounterScope } from "./counters";
import {
  isQuotePendingError,
  isRecoverableOutputCollision,
} from "./outputCollisions";
import { insertProofs, toNewProofs } from "./proofs";
import { answerAt, checkProofStates, unspentProofs } from "./proofStates";
import type {
  LatestRecord,
  QuoteRecord,
  QuoteRecordStore,
} from "./quoteRecords";

/**
 * Turning a settled mint quote into `available` proofs, shared by every flow
 * that mints against one (topup, autoswap claim). The caller owns the durable
 * record; this module owns the ordering that makes an interrupted claim
 * resumable: reserved counter slots are persisted before the outputs are
 * derived, the proofs are stored before the record closes, and a quote the
 * mint already reports ISSUED is reclaimed via NUT-09 instead of minted twice.
 */

const MAX_MINT_ATTEMPTS = 5;

/** How far apart the clocks of an account's devices may be. */
const CLOCK_TOLERANCE_SECONDS = 5 * 60;

export const QUOTE_UNPAID = "UNPAID";
export const QUOTE_PAID = "PAID";
export const QUOTE_ISSUED = "ISSUED";

export class UnpaidMintQuote extends MintRejected {
  constructor(mint: MintUrlLike) {
    super({
      mint,
      code: null,
      detail: "mint reported the settled quote as unpaid",
    });
  }
}
type MintUrlLike = ConstructorParameters<typeof MintRejected>[0]["mint"];

/**
 * The mint issued the quote or is about to, but no slot known here holds its
 * unspent outputs. Another device of this wallet may have claimed it without having
 * synced yet, so this never closes a record.
 */
export class QuoteIssuedElsewhere extends MintRejected {}

/** The durable record's claim-relevant slice; flows carry their own extras. */
export interface ClaimableQuote extends QuoteRecord {
  readonly unit: CurrencyUnit;
  readonly keysetId: KeysetId;
  readonly amount: Amount;
}

export interface ClaimedQuote {
  readonly operationId: OperationId;
  readonly tokenText: TokenText;
  readonly amount: Amount;
}

export type QuoteClaimError =
  | MintUnreachable
  | MintRejected
  | CounterLockTimeout;

export interface QuoteClaimContext<R extends ClaimableQuote> {
  readonly kv: KeyValueStoreService;
  readonly inspector: InspectorService;
  readonly proofStore: ProofStoreService;
  readonly operationStore: OperationStoreService;
  readonly wallet: LoadedWallet;
  /** Inspector reason recorded on the proofs the claim stores. */
  readonly reason: string;
  /** Passed to the mint call as-is, e.g. the NUT-20 key of a locked quote. */
  readonly mintConfig?: MintProofsConfig | undefined;
  readonly records: QuoteRecordStore<R>;
}

const counterScopeOf = (record: ClaimableQuote): CounterScope => ({
  mint: record.mint,
  unit: record.unit,
  keysetId: record.keysetId,
});

export const checkMintQuote = (
  wallet: LoadedWallet,
  record: Pick<ClaimableQuote, "mint" | "quoteId">,
): Effect.Effect<MintQuoteBolt11Response, MintUnreachable | MintRejected> =>
  Effect.tryPromise({
    try: () => wallet.checkMintQuoteBolt11(record.quoteId),
    catch: (error) => classifyMintError(record.mint, error),
  });

const claimOf = (
  record: ClaimableQuote,
  proofs: ReadonlyArray<CashuProof>,
): Effect.Effect<ClaimedQuote, MintRejected> => {
  const encoded = encodeCashuProofs({
    mint: record.mint,
    unit: record.unit,
    memo: null,
    proofs,
  });
  return encoded === null
    ? Effect.fail(malformedProofs(record))
    : Effect.succeed({
        operationId: record.id,
        tokenText: encoded.tokenText,
        amount: encoded.amount,
      });
};

const malformedProofs = (record: ClaimableQuote) =>
  new MintRejected({
    mint: record.mint,
    code: null,
    detail: "mint returned malformed proofs for the mint quote",
  });

const storeProofs = <R extends ClaimableQuote>(
  ctx: QuoteClaimContext<R>,
  record: R,
  proofs: ReadonlyArray<CashuProof>,
): Effect.Effect<void, MintRejected> => {
  const fresh = toNewProofs(
    proofs,
    record.mint,
    record.unit,
    "available",
    null,
  );
  return fresh === null
    ? Effect.fail(malformedProofs(record))
    : Effect.asVoid(insertProofs(ctx, fresh, ctx.reason));
};

/** How many of the leading proofs add up to exactly `amount`; null when none do. */
const outputsWorth = (
  proofs: ReadonlyArray<{ readonly amount: number }>,
  amount: number,
): number | null => {
  let total = 0;
  for (const [index, proof] of proofs.entries()) {
    total += proof.amount;
    if (total >= amount) return total === amount ? index + 1 : null;
  }
  return null;
};

interface ReclaimedSlot {
  readonly slot: number;
  readonly claimed: ClaimedQuote;
  /** The slot held proofs this device had not stored. */
  readonly storedNew: boolean;
}

/**
 * Restores the outputs `slot` derives (NUT-09) and stores the unspent ones
 * this device misses. Null when the slot holds none of the quote's outputs,
 * or only ones spent without this device ever storing them.
 */
const reclaimSlot = <R extends ClaimableQuote>(
  ctx: QuoteClaimContext<R>,
  { record, done, ownSlot }: LatestRecord<R>,
  slot: number,
): Effect.Effect<ReclaimedSlot | null, QuoteClaimError> =>
  Effect.gen(function* () {
    const restored = yield* Effect.tryPromise({
      try: () =>
        ctx.wallet.restore(slot, QUOTE_OUTPUT_BLOCK, {
          keysetId: record.keysetId,
        }),
      catch: (error) => classifyMintError(record.mint, error),
    });
    const proofs = toDomainProofs(restored.proofs);
    if (proofs === null) return yield* malformedProofs(record);
    // The slot's leading outputs add up to the quote, or it was not minted here.
    const count = outputsWorth(proofs, record.amount);
    if (count === null) return null;
    const quoteProofs = proofs.slice(0, count);
    const cashuProofs = restored.proofs.slice(0, count);
    const claimed = yield* claimOf(record, cashuProofs);
    // The device that closed the record stored these proofs; they sync in.
    if (done && slot !== ownSlot) return { slot, claimed, storedNew: false };

    const stored = yield* ctx.proofStore.findBySecrets(
      quoteProofs.map(({ secret }) => secret),
    );
    const known = new Set(stored.map(({ secret }) => secret));
    const missing = quoteProofs.filter(({ secret }) => !known.has(secret));
    // All stored well before the quote existed: another issuance this device's
    // counter reused the slot of. One missing proof rules it out.
    if (
      missing.length === 0 &&
      stored.every(
        ({ createdAt }) =>
          createdAt + CLOCK_TOLERANCE_SECONDS < record.createdAt,
      )
    )
      return null;
    const states = yield* checkProofStates(ctx.wallet, record.mint, missing);
    const spendable = new Set(
      unspentProofs(missing, states).map(({ secret }) => secret),
    );
    // Only unspent, missing proofs are stored, so none counts twice.
    if (spendable.size > 0) {
      yield* storeProofs(
        ctx,
        record,
        cashuProofs.filter(({ secret }) => spendable.has(secret)),
      );
    }
    const spent = missing.filter(
      (_, index) => answerAt(states, index) === "spent",
    );
    if (spendable.size + spent.length < missing.length) {
      return yield* new MintRejected({
        mint: record.mint,
        code: null,
        detail:
          "quote already issued and the mint has not confirmed the state of all its reserved outputs",
      });
    }
    return spent.length === quoteProofs.length
      ? null
      : { slot, claimed, storedNew: spendable.size > 0 };
  });

/**
 * The quote is spent at the mint: by this device before a crash lost the
 * response, or by another one. Both this device's own slot and the record's
 * are searched before the record closes, because the record holds only the
 * slot of whichever device wrote last.
 */
const reclaimIssued = <R extends ClaimableQuote>(
  ctx: QuoteClaimContext<R>,
  latest: LatestRecord<R>,
): Effect.Effect<ClaimedQuote, QuoteClaimError> =>
  Effect.gen(function* () {
    const { record, done, ownSlot } = latest;
    const found: ReclaimedSlot[] = [];
    for (const slot of new Set([ownSlot, record.counter])) {
      if (slot === null) continue;
      const reclaimed = yield* reclaimSlot(ctx, latest, slot);
      if (reclaimed !== null) found.push(reclaimed);
    }
    const best = found.find(({ storedNew }) => storedNew) ?? found[0];
    if (best === undefined) {
      // The record is closed and the mint signed nothing for this device.
      if (done) yield* ctx.records.dropOwnSlot(record);
      return yield* new QuoteIssuedElsewhere({
        mint: record.mint,
        code: null,
        detail: "quote already issued and no known slot holds unspent outputs",
      });
    }
    yield* ctx.records.settle({ ...record, counter: best.slot }, "done");
    return best.claimed;
  });

/**
 * Mints the settled quote under the counter lock. Every attempt re-reads the
 * quote state first: a lost response looks exactly like a counter collision
 * from here, and only the mint's own `ISSUED` distinguishes "already minted,
 * reclaim it" from "someone else burned these slots, move past them".
 */
export const claimMintQuote = <R extends ClaimableQuote>(
  ctx: QuoteClaimContext<R>,
  pending: R,
): Effect.Effect<ClaimedQuote, QuoteClaimError> => {
  const scope = counterScopeOf(pending);
  return withCounterLock(
    ctx.kv,
    scope,
  )(
    Effect.gen(function* () {
      let lastCollision: unknown = null;
      for (let attempt = 0; attempt < MAX_MINT_ATTEMPTS; attempt += 1) {
        const quote = yield* checkMintQuote(ctx.wallet, pending);
        const latest = yield* ctx.records.latest(pending);
        // A record closed meanwhile outranks a state the mint sent earlier.
        if (quote.state === QUOTE_ISSUED || latest.done) {
          return yield* reclaimIssued(ctx, latest);
        }
        if (quote.state === QUOTE_UNPAID) {
          return yield* new UnpaidMintQuote(pending.mint);
        }

        const counter =
          latest.ownSlot ??
          latest.record.counter ??
          (yield* nextCounter(ctx, ctx.wallet, scope));
        // Both writes land before the outputs are derived: a crash now
        // resumes onto the same slots instead of burning a second block.
        const record = yield* ctx.records.withCounter(latest.record, counter);
        yield* advanceCounterTo(
          ctx.kv,
          ctx.inspector,
          scope,
          counter + QUOTE_OUTPUT_BLOCK,
          "used",
        );

        const outcome = yield* Effect.result(
          Effect.tryPromise({
            try: () =>
              ctx.wallet.mintProofsBolt11(
                record.amount,
                record.quoteId,
                ctx.mintConfig,
                { type: "deterministic", counter },
              ),
            catch: (error): unknown => error,
          }),
        );
        if (Result.isSuccess(outcome)) {
          const claimed = yield* claimOf(record, outcome.success);
          yield* storeProofs(ctx, record, outcome.success);
          // Proofs first: a crash before the record closes costs one reclaim
          // scan on resume, never the funds.
          yield* ctx.records.settle(record, "done");
          return claimed;
        }
        const raw = outcome.failure;
        const error = classifyMintError(record.mint, raw);
        // Another device may have minted it since the check. Its slot must be
        // read before a collision moves the record past it.
        if (error._tag === "MintRejected") {
          const refused = yield* Effect.result(
            checkMintQuote(ctx.wallet, record),
          );
          if (
            Result.isSuccess(refused) &&
            refused.success.state === QUOTE_ISSUED
          ) {
            return yield* reclaimIssued(ctx, yield* ctx.records.latest(record));
          }
          // Without the mint's word the slot may be the one it signed.
          if (Result.isFailure(refused) && isRecoverableOutputCollision(raw)) {
            return yield* Effect.fail(refused.failure);
          }
        }
        if (isQuotePendingError(raw)) {
          return yield* new QuoteIssuedElsewhere({
            mint: record.mint,
            code: null,
            detail: "the mint is issuing the quote to another request",
          });
        }
        if (!isRecoverableOutputCollision(raw)) {
          return yield* Effect.fail(error);
        }
        lastCollision = raw;
        yield* ctx.records.withCounter(
          record,
          yield* recoverFromCollision(
            {
              kv: ctx.kv,
              inspector: ctx.inspector,
              wallet: ctx.wallet,
              scope,
              fallbackBump: QUOTE_OUTPUT_BLOCK,
            },
            counter,
            raw,
          ),
        );
      }
      return yield* Effect.fail(classifyMintError(pending.mint, lastCollision));
    }),
  );
};
