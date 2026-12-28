import type { Proof as CashuProof, SwapPreview } from "@cashu/cashu-ts";
import { Duration, Effect, Ref, Result, Schema } from "effect";
import {
  AmountConsumedByFee,
  CounterLockTimeout,
  MintRejected,
  MintUnreachable,
  ReceiveDeferred,
  TokenAlreadyKnown,
  TokenAlreadySpent,
  TokenParseFailed,
} from "../../domain/errors";
import {
  Amount,
  CurrencyUnit,
  NonNegativeAmount,
  UnixSeconds,
} from "../../domain/primitives";
import { sat } from "../../internal/units";
import type { KeysetId, MintUrl, TokenText } from "../../domain/primitives";
import type { InspectorService } from "../../inspector/Inspector";
import { answerWithin } from "../../internal/answerWithin";
import { recoverFromCollision } from "../../internal/collisionRecovery";
import {
  advanceCounterTo,
  nextCounter,
  withCounterLock,
} from "../../internal/counters";
import type { CounterScope } from "../../internal/counters";
import { withKeyLease } from "../../internal/lease";
import {
  insertOperation,
  inspectOperationWith,
  patchOperation,
} from "../../internal/operations";
import {
  isDuplicateOutputsError,
  isOutputsAlreadySignedError,
  isRecoverableOutputCollision,
  isTokenAlreadySpentError,
} from "../../internal/outputCollisions";
import {
  insertProofs,
  setProofState,
  knownSecretsOf,
  toNewProofs,
} from "../../internal/proofs";
import {
  checkProofStates,
  spentSecrets,
  unspentProofs,
} from "../../internal/proofStates";
import { malformedSwapProofs } from "../../internal/spend";
import { nowSeconds } from "../../internal/time";
import { inputFeeForProofs } from "../../mint/internal/keysetFees";
import {
  boundKeysetId,
  classifyUnlessVerdict,
} from "../../mint/internal/WalletInstances";
import type {
  LoadedWallet,
  WalletInstances,
} from "../../mint/internal/WalletInstances";
import type { KeyValueStoreService } from "../../ports/KeyValueStore";
import { NewOperation, StoredOperation } from "../../ports/OperationStore";
import type {
  OperationPatch,
  OperationStoreService,
} from "../../ports/OperationStore";
import type { ProofStoreService, StoredProof } from "../../ports/ProofStore";
import {
  decodeTokenText,
  extractTokenText,
  parseTokenText,
} from "../../token/codec";
import type { DecodedToken, Proof } from "../../token/domain";
import {
  encodeCashuProofs,
  toDomainProofs,
} from "../../token/internal/cashuProofs";
import { ReceiveError, ReceiveReceipt } from "../domain";
import type { ReceiveDraft } from "../domain";
import type { P2pkUnlockingKey } from "../../domain/p2pk";
import { dropKept, findKept, isSameSlot, keepReceive } from "./keptReceive";
import type { OutputSlot } from "./keptReceive";
import { lockedAgainst } from "./locks";

const MAX_SWAP_ATTEMPTS = 5;
/** Fallback bump (one output block) when restore cannot locate the collision. */
const COLLISION_FALLBACK_BUMP = 64;

/**
 * cashu-ts sets no HTTP timeout, and a receive holds the wallet's queue. The
 * attempt's slot is recorded, so a swap that runs after this is recovered.
 */
const SWAP_ANSWER_TIMEOUT = Duration.seconds(60);

type AcceptFailure =
  | MintUnreachable
  | MintRejected
  | TokenAlreadySpent
  | CounterLockTimeout;

const isTransient = (error: AcceptFailure): boolean =>
  error._tag === "MintUnreachable" || error._tag === "CounterLockTimeout";

/** Serialized onto failed transfers; every member is a tagged Schema error. */
const encodeStoredError = Schema.encodeSync(
  Schema.fromJsonString(ReceiveError),
);

/** A token found in arbitrary text, decoded to what accepting it needs. */
export interface ReceivableToken {
  readonly tokenText: TokenText;
  readonly mint: MintUrl;
  readonly unit: CurrencyUnit;
  readonly memo: string | null;
  readonly amount: Amount;
}

export const parseReceivable = (
  text: string,
): Effect.Effect<ReceivableToken, TokenParseFailed> =>
  Effect.suspend(() => {
    if (text.trim() === "") {
      return new TokenParseFailed({ reason: "empty", detail: null });
    }
    const tokenText = extractTokenText(text);
    if (tokenText === null) {
      return new TokenParseFailed({ reason: "no-token-found", detail: null });
    }
    const parsed = parseTokenText(tokenText);
    if (parsed === null) {
      return new TokenParseFailed({ reason: "undecodable", detail: null });
    }
    if (parsed.mint === null) {
      return new TokenParseFailed({
        reason: "undecodable",
        detail: "token does not state its mint",
      });
    }
    return Effect.succeed({
      tokenText,
      mint: parsed.mint,
      unit: parsed.unit ?? sat,
      memo: parsed.memo,
      amount: parsed.amount,
    });
  });

/** Token text (draft and receipt encodings) carries proof secrets. */
export interface ReceiveContext {
  readonly kv: KeyValueStoreService;
  readonly proofStore: ProofStoreService;
  readonly operationStore: OperationStoreService;
  readonly instances: WalletInstances["Service"];
  readonly inspector: InspectorService;
  /** Signs for P2PK-locked inputs; set per call, never stored or logged. */
  readonly unlockingKey?: P2pkUnlockingKey | null;
}

/**
 * The transfer whose text is being re-received (`Tokens.returnToWallet`):
 * ignored by dedup, and the one that carries the outcome. A failed
 * `receive` is retried in place; a `send` is taken back, its handed-out
 * proofs dying at the mint the moment the fresh ones are signed.
 */
export interface ReplacedTransfer {
  readonly operation: StoredOperation;
  /** Inspector reason for everything this re-receive touches. */
  readonly reason: string;
}

const prepareSwap = (
  wallet: LoadedWallet,
  mint: MintUrl,
  tokenText: TokenText,
  keysetId: KeysetId,
  counter: number,
): Effect.Effect<SwapPreview, MintUnreachable | MintRejected> =>
  Effect.tryPromise({
    try: () =>
      wallet.prepareSwapToReceive(
        tokenText,
        { keysetId },
        { type: "deterministic", counter },
      ),
    catch: (error) => classifyUnlessVerdict(mint, error),
  });

const outputCount = (preview: SwapPreview): number =>
  (preview.keepOutputs?.length ?? 0) + (preview.sendOutputs?.length ?? 0);

/**
 * Swaps under the caller's counter lock. Each attempt burns its whole output
 * range, then reports its first slot through `onAttempt`, before the
 * request leaves, so whatever the mint signed in that range belongs to this
 * swap alone and restores after a lost response or a reload.
 */
const swapAtMint = (
  ctx: ReceiveContext,
  wallet: LoadedWallet,
  scope: CounterScope,
  tokenText: TokenText,
  onAttempt: (counter: number) => Effect.Effect<void>,
  /** The slot of an attempt to repeat, which a collision ends; a fresh one otherwise. */
  startAt: number | null = null,
): Effect.Effect<ReadonlyArray<CashuProof>, AcceptFailure> =>
  Effect.gen(function* () {
    let counter = startAt ?? (yield* nextCounter(ctx, wallet, scope));
    let lastCollision: unknown = null;
    for (let attempt = 0; attempt < MAX_SWAP_ATTEMPTS; attempt += 1) {
      const preview = yield* prepareSwap(
        wallet,
        scope.mint,
        tokenText,
        scope.keysetId,
        counter,
      );
      // Burned before it is recorded: a recorded slot must never be reused.
      yield* advanceCounterTo(
        ctx.kv,
        ctx.inspector,
        scope,
        counter + outputCount(preview),
        "used",
      );
      yield* onAttempt(counter);
      const outcome = yield* Effect.result(
        Effect.tryPromise({
          try: () =>
            wallet.completeSwap(preview, ctx.unlockingKey ?? undefined),
          catch: (error): unknown => error,
        }).pipe(
          Effect.timeoutOrElse({
            duration: SWAP_ANSWER_TIMEOUT,
            orElse: () =>
              Effect.fail(new TypeError("the swap was not answered in time")),
          }),
        ),
      );
      if (Result.isSuccess(outcome)) return outcome.success.keep;
      const raw = outcome.failure;
      if (isTokenAlreadySpentError(raw)) {
        return yield* new TokenAlreadySpent({ mint: scope.mint });
      }
      if (startAt !== null || !isRecoverableOutputCollision(raw)) {
        return yield* Effect.fail(classifyUnlessVerdict(scope.mint, raw));
      }
      lastCollision = raw;
      counter = yield* recoverFromCollision(
        {
          kv: ctx.kv,
          inspector: ctx.inspector,
          wallet,
          scope,
          fallbackBump: COLLISION_FALLBACK_BUMP,
        },
        counter,
        raw,
      );
    }
    return yield* Effect.fail(classifyUnlessVerdict(scope.mint, lastCollision));
  });

const sortedAmounts = (
  outputs: ReadonlyArray<{ readonly amount: { toNumber(): number } }>,
): string =>
  outputs
    .map(({ amount }) => amount.toNumber())
    .sort((a, b) => a - b)
    .join(",");

/** Whether the outputs at the operation's recorded slot were signed for it. */
const ownsItsSlot = ({ kind, status, receivedAt }: StoredOperation): boolean =>
  kind === "send"
    ? status === "returned"
    : kind === "receive"
      ? receivedAt !== undefined
      : status === "done";

/**
 * What the mint signed for the transfer's latest attempt, re-derived from its
 * persisted slot via NUT-09. Empty when that attempt never reached the mint,
 * or when another device on the seed used the slot: it holds other amounts, or
 * that device's operation owns it or booked its proofs.
 */
export const restoreLatestAttempt = (
  ctx: Pick<ReceiveContext, "inspector" | "operationStore" | "proofStore">,
  wallet: LoadedWallet,
  transfer: StoredOperation,
): Effect.Effect<ReadonlyArray<CashuProof>, MintUnreachable | MintRejected> =>
  Effect.gen(function* () {
    const { counter, keysetId, mint, tokenText } = transfer;
    if (counter === null || keysetId === null || tokenText === null) return [];
    // Planning the outputs needs the keys of a keyset rotated out since.
    yield* Effect.tryPromise({
      try: () => wallet.keyChain.ensureKeysetKeys(keysetId),
      catch: (error) => classifyUnlessVerdict(mint, error),
    }).pipe(
      Effect.catchTag("MintRejected", () => Effect.void),
      answerWithin(mint, "loading the attempt's keyset keys"),
    );
    const preview = yield* prepareSwap(
      wallet,
      mint,
      tokenText,
      keysetId,
      counter,
    );
    const restored = yield* Effect.tryPromise({
      try: () => wallet.restore(counter, outputCount(preview), { keysetId }),
      catch: (error) => classifyUnlessVerdict(mint, error),
    }).pipe(
      inspectOperationWith(
        ctx.inspector,
        "receive.restoreAttempt",
        { mint, operationId: transfer.id, counter },
        ({ proofs }) => ({ proofs: proofs.length }),
      ),
    );
    const planned = [
      ...(preview.keepOutputs ?? []),
      ...(preview.sendOutputs ?? []),
    ].map((output) => output.blindedMessage);
    if (sortedAmounts(restored.proofs) !== sortedAmounts(planned)) return [];
    const slotOwned = (yield* ctx.operationStore.loadAll).some(
      (other) =>
        other.id !== transfer.id &&
        ownsItsSlot(other) &&
        other.mint === mint &&
        other.keysetId === keysetId &&
        other.counter === counter,
    );
    const bookedElsewhere = (yield* ctx.proofStore.findBySecrets(
      restored.proofs.map((proof) => proof.secret),
    )).some(
      ({ operationId }) => operationId !== null && operationId !== transfer.id,
    );
    return slotOwned || bookedElsewhere ? [] : restored.proofs;
  });

const advertisesStateCheck = (wallet: LoadedWallet): boolean =>
  wallet.getMintInfo().isSupported(7).supported;

const unanswered = (mint: MintUrl): MintUnreachable =>
  new MintUnreachable({
    mint,
    detail: "mint did not report the state of every proof",
  });

/**
 * Splits `proofs` by the mint's NUT-07 answer; any proof it left unanswered
 * fails the whole check, so a receive never closes on a guess.
 */
const answeredStates = (
  wallet: LoadedWallet,
  mint: MintUrl,
  proofs: ReadonlyArray<Proof>,
): Effect.Effect<
  {
    readonly spent: ReadonlySet<string>;
    readonly unspent: ReadonlySet<string>;
  },
  MintUnreachable | MintRejected
> =>
  Effect.gen(function* () {
    const states = yield* checkProofStates(wallet, mint, proofs);
    const spent = spentSecrets(proofs, states);
    const unspent = new Set(
      unspentProofs(proofs, states).map((proof) => proof.secret),
    );
    if (spent.size + unspent.size < proofs.length) {
      return yield* unanswered(mint);
    }
    return { spent, unspent };
  });

/**
 * Restored proofs the inventory still lacks and the mint reports unspent, so
 * a crash between storing them and closing the transfer cannot import them
 * twice. A mint without NUT-07 can't confirm them; they are kept, since
 * nothing else would ever bring them back.
 */
const unstoredUnspent = (
  ctx: ReceiveContext,
  wallet: LoadedWallet,
  mint: MintUrl,
  proofs: ReadonlyArray<CashuProof>,
): Effect.Effect<ReadonlyArray<CashuProof>, MintUnreachable | MintRejected> =>
  Effect.gen(function* () {
    const known = yield* knownSecretsOf(ctx.proofStore, proofs);
    const unstored = proofs.filter((proof) => !known.has(proof.secret));
    const decoded = toDomainProofs(unstored);
    if (decoded === null) return yield* malformedSwapProofs(mint);
    if (!advertisesStateCheck(wallet)) return unstored;
    const { unspent } = yield* answeredStates(wallet, mint, decoded).pipe(
      // The mint did sign these, so a failed check is worth a retry.
      Effect.mapError(({ detail }) => new MintUnreachable({ mint, detail })),
    );
    return unstored.filter((proof) => unspent.has(proof.secret));
  });

/**
 * Outputs at the recorded slot are this receive's only if the mint spent the
 * token: another device may have signed that slot for something else while
 * this receive never reached the mint.
 */
const isTokenSpent = (
  wallet: LoadedWallet,
  mint: MintUrl,
  inputs: ReadonlyArray<Proof>,
): Effect.Effect<boolean, MintUnreachable | MintRejected> =>
  Effect.map(
    answeredStates(wallet, mint, inputs),
    ({ spent }) => spent.size === inputs.length,
  );

/** Stores `fresh` as balance; the receipt encodes everything the mint signed. */
const keepSigned = (
  ctx: ReceiveContext,
  parsed: ReceivableToken,
  signed: ReadonlyArray<CashuProof>,
  fresh: ReadonlyArray<CashuProof>,
  reason: string,
): Effect.Effect<AcceptedToken, MintRejected> =>
  Effect.gen(function* () {
    const encoded = encodeCashuProofs({
      mint: parsed.mint,
      unit: parsed.unit,
      memo: parsed.memo,
      proofs: signed,
    });
    const rows = toNewProofs(
      fresh,
      parsed.mint,
      parsed.unit,
      "available",
      null,
    );
    if (encoded === null || rows === null) {
      return yield* malformedSwapProofs(parsed.mint);
    }
    const stored = yield* insertProofs(ctx, rows, reason);
    return {
      proofIds: stored.map((proof) => proof.id),
      tokenText: encoded.tokenText,
      amount: encoded.amount,
    };
  });

interface AcceptedToken {
  readonly proofIds: ReceiveReceipt["proofIds"];
  readonly tokenText: TokenText;
  readonly amount: Amount;
  /** Where the mint signed them, when that is not the transfer's own slot. */
  readonly slot?: OutputSlot;
}

/**
 * Finishes `transfer` from the outputs of its recorded attempt when the mint
 * signed them and spent the token; null otherwise.
 */
const finishFromRestore = (
  ctx: ReceiveContext,
  wallet: LoadedWallet,
  parsed: ReceivableToken,
  /** Asked only once the slot restored something. */
  tokenSpent: Effect.Effect<boolean, MintUnreachable | MintRejected>,
  transfer: StoredOperation,
  reason: string,
): Effect.Effect<AcceptedToken | null, MintUnreachable | MintRejected> =>
  Effect.gen(function* () {
    const restored = yield* restoreLatestAttempt(ctx, wallet, transfer).pipe(
      // A mint that will not restore leaves nothing to recover from.
      Effect.catchTag("MintRejected", () => Effect.succeed([])),
    );
    if (restored.length === 0 || !(yield* tokenSpent)) return null;
    const fresh = yield* unstoredUnspent(ctx, wallet, parsed.mint, restored);
    return yield* keepSigned(ctx, parsed, restored, fresh, reason);
  });

/**
 * Swaps the token under the caller's counter lock, each attempt's slot
 * persisted on `transfer`, and stores what the mint signed.
 */
const swapAndKeep = (
  ctx: ReceiveContext,
  wallet: LoadedWallet,
  scope: CounterScope,
  parsed: ReceivableToken,
  transfer: StoredOperation | null,
  reason: string,
  startAt: number | null = null,
): Effect.Effect<AcceptedToken, AcceptFailure> =>
  Effect.gen(function* () {
    const swapped = yield* swapAtMint(
      ctx,
      wallet,
      scope,
      parsed.tokenText,
      (counter) =>
        transfer === null
          ? Effect.void
          : Effect.andThen(
              transfer.kind === "receive"
                ? keepReceive(ctx.kv, parsed.tokenText, {
                    keysetId: scope.keysetId,
                    counter,
                  })
                : Effect.void,
              patchOperation(
                ctx,
                transfer,
                { keysetId: scope.keysetId, counter },
                reason,
              ),
            ),
      startAt,
    );
    return yield* keepSigned(ctx, parsed, swapped, swapped, reason);
  });

/** Every slot a swap of the token may have been signed at, newest first. */
const slotsOf = (
  ctx: ReceiveContext,
  transfer: StoredOperation,
  tokenText: TokenText,
): Effect.Effect<ReadonlyArray<OutputSlot>> =>
  Effect.map(findKept(ctx.kv, tokenText), (kept) => {
    const own = [...(kept?.attempts ?? [])].reverse();
    const { keysetId, counter } = transfer;
    if (keysetId === null || counter === null) return own;
    const stored = { keysetId, counter };
    return own.some((slot) => isSameSlot(slot, stored))
      ? own
      : [...own, stored];
  });

/** `finishFromRestore` over each slot of `slotsOf` until one holds the outputs. */
const finishFromSlots = (
  ctx: ReceiveContext,
  wallet: LoadedWallet,
  parsed: ReceivableToken,
  tokenSpent: Effect.Effect<boolean, MintUnreachable | MintRejected>,
  transfer: StoredOperation,
  reason: string,
): Effect.Effect<AcceptedToken | null, MintUnreachable | MintRejected> =>
  Effect.gen(function* () {
    for (const slot of yield* slotsOf(ctx, transfer, parsed.tokenText)) {
      const finished = yield* finishFromRestore(
        ctx,
        wallet,
        parsed,
        tokenSpent,
        new StoredOperation({ ...transfer, ...slot }),
        reason,
      );
      if (finished !== null) return { ...finished, slot };
    }
    return null;
  });

/**
 * Swaps a receive under the caller's counter lock. An earlier attempt whose
 * answer was lost is repeated for the same outputs, so a first request still
 * on its way signs what this one asks for. A mint that then calls the token
 * spent or the outputs signed may be describing this device's own swap, so
 * its recorded slots are searched before the answer is believed.
 */
const swapReceive = (
  ctx: ReceiveContext,
  wallet: LoadedWallet,
  scope: CounterScope,
  parsed: ReceivableToken,
  inputs: ReadonlyArray<Proof>,
  transfer: StoredOperation,
  reason: string,
): Effect.Effect<AcceptedToken, AcceptFailure> =>
  Effect.gen(function* () {
    const swapFrom = (slot: number | null) =>
      Effect.result(
        swapAndKeep(ctx, wallet, scope, parsed, transfer, reason, slot),
      );
    const ownSwap = (error: AcceptFailure) =>
      finishFromSlots(
        ctx,
        wallet,
        parsed,
        error._tag === "TokenAlreadySpent"
          ? Effect.succeed(true)
          : advertisesStateCheck(wallet)
            ? isTokenSpent(wallet, parsed.mint, inputs)
            : Effect.succeed(false),
        transfer,
        reason,
      );
    const kept = yield* findKept(ctx.kv, parsed.tokenText);
    const earlier = kept?.attempts.at(-1);
    const repeated =
      earlier?.keysetId === scope.keysetId ? earlier.counter : null;
    let outcome = yield* swapFrom(repeated);
    if (Result.isSuccess(outcome)) return outcome.success;
    if (repeated !== null && isRecoverableOutputCollision(outcome.failure)) {
      const own = yield* ownSwap(outcome.failure);
      if (own !== null) return own;
      // Signed for another device on the seed, so the earlier attempt can never run.
      outcome = yield* swapFrom(null);
      if (Result.isSuccess(outcome)) return outcome.success;
    }
    const error = outcome.failure;
    if (isTransient(error)) return yield* error;
    return (yield* ownSwap(error)) ?? (yield* error);
  });

/**
 * Takes a send back under the caller's counter lock. An earlier attempt whose
 * answer was lost may have spent the token itself: outputs the mint signed for
 * it are booked, and otherwise the attempt is repeated for the same outputs,
 * so a first request still on its way cannot pass for the recipient's claim.
 * While the mint can't tell who spent the token, the send is left as it is.
 */
const takeBack = (
  ctx: ReceiveContext,
  wallet: LoadedWallet,
  scope: CounterScope,
  parsed: ReceivableToken,
  inputs: ReadonlyArray<Proof>,
  send: StoredOperation,
  reason: string,
): Effect.Effect<AcceptedToken, AcceptFailure> => {
  if (send.counter === null)
    return swapAndKeep(ctx, wallet, scope, parsed, send, reason);
  const settleEarlier = Effect.gen(function* () {
    const signed = yield* Effect.result(
      restoreLatestAttempt(ctx, wallet, send),
    );
    if (Result.isSuccess(signed) && signed.success.length === 0) return null;
    if (Result.isFailure(signed) && signed.failure._tag === "MintUnreachable")
      return yield* signed.failure;
    if (!advertisesStateCheck(wallet)) return yield* unanswered(parsed.mint);
    if (!(yield* isTokenSpent(wallet, parsed.mint, inputs))) return null;
    if (Result.isFailure(signed)) return yield* signed.failure;
    const { success } = signed;
    const fresh = yield* unstoredUnspent(ctx, wallet, parsed.mint, success);
    return yield* keepSigned(ctx, parsed, success, fresh, reason);
  });
  const swapFrom = (slot: number | null) =>
    swapAndKeep(ctx, wallet, scope, parsed, send, reason, slot);
  return Effect.gen(function* () {
    const settled = yield* settleEarlier;
    if (settled !== null) return settled;
    if (send.keysetId !== scope.keysetId) return yield* swapFrom(null);
    const repeated = yield* Effect.result(swapFrom(send.counter));
    if (Result.isSuccess(repeated)) return repeated.success;
    const error = repeated.failure;
    if (isTransient(error)) return yield* error;
    const late = yield* settleEarlier;
    if (late !== null) return late;
    // Signed for another device on the seed, so the earlier attempt can never run.
    return isOutputsAlreadySignedError(error) || isDuplicateOutputsError(error)
      ? yield* swapFrom(null)
      : yield* error;
  });
};

const counterScopeFor = (
  wallet: LoadedWallet,
  parsed: ReceivableToken,
): Effect.Effect<CounterScope, MintRejected> =>
  Effect.map(boundKeysetId(parsed.mint, wallet), (keysetId) => ({
    mint: parsed.mint,
    unit: parsed.unit,
    keysetId,
  }));

/** Re-signs the token at the mint and stores the fresh proofs as balance. */
export const acceptAtMint = (
  ctx: ReceiveContext,
  wallet: LoadedWallet,
  parsed: ReceivableToken,
  reason: string,
): Effect.Effect<AcceptedToken, AcceptFailure> =>
  Effect.flatMap(counterScopeFor(wallet, parsed), (scope) =>
    withCounterLock(
      ctx.kv,
      scope,
    )(swapAndKeep(ctx, wallet, scope, parsed, null, reason)),
  );

const decodeAgainst = (
  wallet: LoadedWallet,
  tokenText: TokenText,
): DecodedToken | null =>
  decodeTokenText(
    tokenText,
    wallet.keyChain.getKeysets().map((keyset) => keyset.id),
  ) ?? decodeTokenText(tokenText);

const refreshKeysets = (
  wallet: LoadedWallet,
  mint: MintUrl,
): Effect.Effect<void, MintUnreachable | MintRejected> =>
  Effect.tryPromise({
    try: () => wallet.loadMint(true),
    catch: (error) => classifyUnlessVerdict(mint, error),
  }).pipe(answerWithin(mint, "refreshing the mint's keysets"));

/**
 * The token's proofs, its short v2 keyset ids (v4 text) expanded against the
 * mint's keysets, refreshed once when they do not resolve. Without its
 * proofs a receive could not ask the mint about them, so it writes nothing.
 * Ids that the refreshed keysets still do not resolve name no keyset of the
 * mint, so the token is undecodable for good.
 */
const decodeProofs = (
  wallet: LoadedWallet,
  parsed: ReceivableToken,
): Effect.Effect<
  DecodedToken,
  MintUnreachable | MintRejected | TokenParseFailed
> =>
  Effect.gen(function* () {
    const cached = decodeAgainst(wallet, parsed.tokenText);
    if (cached !== null) return cached;
    yield* refreshKeysets(wallet, parsed.mint);
    const refreshed = decodeAgainst(wallet, parsed.tokenText);
    if (refreshed !== null) return refreshed;
    return yield* new TokenParseFailed({
      reason: "undecodable",
      detail: "token proofs name no keyset of the mint",
    });
  });

/**
 * A loaded wallet holds keys only for the mint's active keysets, and the swap
 * checks each input's DLEQ against its keyset's keys, so a token signed by a
 * rotated-out keyset needs those keys fetched first. Ids the mint does not
 * list are left to the swap, which refuses them.
 */
const decodeInputs = (
  wallet: LoadedWallet,
  parsed: ReceivableToken,
): Effect.Effect<
  DecodedToken,
  MintUnreachable | MintRejected | TokenParseFailed
> =>
  Effect.tap(decodeProofs(wallet, parsed), (decoded) =>
    Effect.gen(function* () {
      const named = new Set<string>(decoded.proofs.map((proof) => proof.id));
      const listed = () =>
        wallet.keyChain.getKeysets().filter((keyset) => named.has(keyset.id));
      // A keyset the mint introduced since the wallet was loaded. A mint that
      // does not answer is left to the state check, which defers the token.
      if (listed().length < named.size)
        yield* Effect.ignore(refreshKeysets(wallet, parsed.mint));
      yield* Effect.tryPromise({
        try: () =>
          Promise.all(
            listed().map((keyset) =>
              wallet.keyChain.ensureKeysetKeys(keyset.id),
            ),
          ),
        catch: (error) => classifyUnlessVerdict(parsed.mint, error),
      }).pipe(answerWithin(parsed.mint, "loading the token's keyset keys"));
    }),
  );

/**
 * The mint's NUT-07 answer for every input, asked before a receive writes
 * anything. Null for a mint that does not advertise the check, which would
 * refuse every receive if its answer were required.
 */
const inputStates = (
  wallet: LoadedWallet,
  mint: MintUrl,
  decoded: DecodedToken,
): Effect.Effect<
  { readonly spent: ReadonlySet<string> } | null,
  MintUnreachable | MintRejected
> =>
  !advertisesStateCheck(wallet)
    ? Effect.succeed(null)
    : answeredStates(wallet, mint, decoded.proofs);

/** Proofs a transfer handed out and still accounts for. */
const proofsOf = (
  proofs: ReadonlyArray<StoredProof>,
  operation: StoredOperation,
): ReadonlyArray<StoredProof> =>
  proofs.filter(
    (proof) =>
      proof.operationId === operation.id &&
      (proof.state === "handedOut" || proof.state === "externalized"),
  );

const isTransfer = (operation: StoredOperation): boolean =>
  operation.kind === "send" || operation.kind === "receive";

const isFailedReceive = (operation: StoredOperation): boolean =>
  operation.kind === "receive" && operation.status === "failed";

/**
 * Dedup: the text is known when a transfer carries it, or when any of its
 * proofs is already in the inventory — a token whose proofs the wallet
 * holds must not be swapped a second time, or the stored copies die. A
 * failed receive holds nothing, so its text is free to be tried again. To
 * an automatic receive that resumes nothing, a text whose deferral was
 * closed is known too.
 */
/** The stored proofs carrying the token's secrets, any state. */
const storedProofsOf = (
  ctx: ReceiveContext,
  decoded: DecodedToken | null,
): Effect.Effect<ReadonlyArray<StoredProof>> =>
  decoded === null
    ? Effect.succeed([])
    : ctx.proofStore.findBySecrets(decoded.proofs.map((proof) => proof.secret));

const findKnown = (
  operations: ReadonlyArray<StoredOperation>,
  proofs: ReadonlyArray<StoredProof>,
  tokenText: TokenText,
  replaced: StoredOperation | null,
  /** The token's proofs, when the text decodes. */
  decoded: DecodedToken | null,
  automatic: boolean,
): TokenAlreadyKnown | null => {
  const closedDeferral =
    automatic && replaced === null
      ? operations.find(
          (operation) =>
            operation.kind === "deferredReceive" &&
            operation.tokenText === tokenText &&
            operation.status !== "pending",
        )
      : undefined;
  if (closedDeferral !== undefined) {
    return new TokenAlreadyKnown({ operationId: closedDeferral.id });
  }
  const transfer = operations.find(
    (operation) =>
      isTransfer(operation) &&
      operation.tokenText === tokenText &&
      operation.id !== replaced?.id &&
      !isFailedReceive(operation),
  );
  if (transfer !== undefined) {
    return new TokenAlreadyKnown({ operationId: transfer.id });
  }
  if (decoded === null) return null;
  const secrets = new Set(decoded.proofs.map((proof) => proof.secret));
  const stored = proofs.find(
    (proof) =>
      secrets.has(proof.secret) &&
      (replaced === null || proof.operationId !== replaced.id),
  );
  return stored === undefined
    ? null
    : new TokenAlreadyKnown({ operationId: stored.operationId });
};

/**
 * A retried receive starts over as `pending`; a send is taken back as it
 * stands. Returns the transfer as now stored, so later patches report the
 * transition they actually make.
 */
const reopen = (
  ctx: ReceiveContext,
  transfer: StoredOperation,
  reason: string,
): Effect.Effect<StoredOperation> => {
  if (transfer.kind !== "receive") return Effect.succeed(transfer);
  const patch = { status: "pending", error: null } as const;
  return Effect.as(
    patchOperation(ctx, transfer, patch, reason),
    new StoredOperation({ ...transfer, ...patch }),
  );
};

const newTokenOperation = (
  kind: "receive" | "deferredReceive",
  parsed: ReceivableToken,
  createdAt: UnixSeconds,
): NewOperation =>
  new NewOperation({
    kind,
    status: "pending",
    mint: parsed.mint,
    unit: parsed.unit,
    keysetId: null,
    amount: parsed.amount,
    feeReserve: null,
    inputsTotal: null,
    quoteId: null,
    invoice: null,
    sourceMint: null,
    counter: null,
    locked: null,
    expiresAt: null,
    createdAt,
    tokenText: parsed.tokenText,
    error: null,
  });

const insertNew = (
  ctx: ReceiveContext,
  kind: "receive" | "deferredReceive",
  parsed: ReceivableToken,
  reason: string,
): Effect.Effect<StoredOperation> =>
  Effect.flatMap(nowSeconds, (now) =>
    insertOperation(
      ctx,
      newTokenOperation(kind, parsed, UnixSeconds.make(now)),
      reason,
    ),
  );

/**
 * A transfer still waiting on this flow: a `send` not yet claimed or taken
 * back, or a receive that never finished (`pending` when a reload or crash
 * cut it short, `failed` when its last attempt failed).
 */
const isUnfinished = (operation: StoredOperation): boolean =>
  operation.kind === "send"
    ? operation.status === "issued" ||
      operation.status === "pending" ||
      operation.status === "externalized"
    : operation.kind === "receive" && operation.status !== "done";

/**
 * The transfer this receive continues, read under the counter lock: the
 * replaced one as stored now, or an unfinished receive of the same text,
 * resumed in place so the slot of its last attempt is not lost.
 */
const findReopened = (
  operations: ReadonlyArray<StoredOperation>,
  tokenText: TokenText,
  replaced: ReplacedTransfer | null,
): StoredOperation | undefined =>
  operations.find((operation) =>
    replaced === null
      ? operation.kind === "receive" &&
        operation.tokenText === tokenText &&
        isUnfinished(operation)
      : operation.id === replaced.operation.id && isUnfinished(operation),
  );

/** A `deferredReceive` still waiting for its mint. */
export type DeferredOperation = StoredOperation & {
  readonly tokenText: TokenText;
};

export const isPendingDeferral = (
  operation: StoredOperation,
): operation is DeferredOperation =>
  operation.kind === "deferredReceive" &&
  operation.status === "pending" &&
  operation.tokenText !== null;

const DEFERRAL_REASON = "deferred-receive";

/**
 * Patches the deferral only while it is still `pending`, as stored now: a
 * deferral another pass or device closed stays as they left it. Takes the
 * mint's receive lease, so it never interleaves with a receive of the mint.
 */
export const closeDeferral = (
  ctx: ReceiveContext,
  deferral: StoredOperation,
  patch: OperationPatch,
): Effect.Effect<void, CounterLockTimeout> =>
  Effect.flatMap(ctx.operationStore.loadAll, (operations) => {
    const current = operations.find(
      (operation) =>
        operation.id === deferral.id && isPendingDeferral(operation),
    );
    return current === undefined
      ? Effect.void
      : patchOperation(ctx, current, patch, DEFERRAL_REASON);
  }).pipe(withReceiveLock(ctx.kv, deferral));

/**
 * Where a received text comes from: pasted or carried by a message
 * (`fresh`, `automatic` when nobody asked for it), a transfer being taken
 * back or retried (`replaced`), or a deferral being retried (`deferred`),
 * whose `recorded` turns true once its receive is written.
 */
type Origin =
  | { readonly _tag: "fresh"; readonly automatic: boolean }
  | { readonly _tag: "replaced"; readonly replaced: ReplacedTransfer }
  | {
      readonly _tag: "deferred";
      readonly deferral: DeferredOperation;
      readonly recorded: Ref.Ref<boolean>;
    };

const replacedOf = (origin: Origin): ReplacedTransfer | null =>
  origin._tag === "replaced" ? origin.replaced : null;

const isAutomatic = (origin: Origin): boolean =>
  origin._tag === "fresh" && origin.automatic;

/**
 * Keeps a fresh token whose mint cannot be used under a `deferredReceive`,
 * whose id never matches the token's `receive`. Without the mint's keysets
 * dedup is by text and by the secrets of a token that decodes on its own. A
 * pending deferral of the text is reused; an unfinished receive of it fails
 * with the mint's error, left for its own resume.
 */
const deferReceive = (
  ctx: ReceiveContext,
  parsed: ReceivableToken,
  error: MintUnreachable | MintRejected,
  automatic: boolean,
): Effect.Effect<
  never,
  ReceiveDeferred | TokenAlreadyKnown | MintUnreachable | MintRejected
> =>
  Effect.gen(function* () {
    const operations = yield* ctx.operationStore.loadAll;
    if (findReopened(operations, parsed.tokenText, null) !== undefined) {
      return yield* Effect.fail(error);
    }
    const decoded = decodeTokenText(parsed.tokenText);
    const known = findKnown(
      operations,
      yield* storedProofsOf(ctx, decoded),
      parsed.tokenText,
      null,
      decoded,
      automatic,
    );
    if (known !== null) return yield* known;
    const deferral =
      operations.find(
        (operation) =>
          isPendingDeferral(operation) &&
          operation.tokenText === parsed.tokenText,
      ) ?? (yield* insertNew(ctx, "deferredReceive", parsed, DEFERRAL_REASON));
    return yield* new ReceiveDeferred({
      mint: parsed.mint,
      operationId: deferral.id,
      amount: parsed.amount,
    });
  });

/**
 * What a mint that cannot be loaded, refreshed or asked means before
 * anything is written: a fresh token is deferred, a retried deferral stays
 * as it is, and a retried transfer fails with the mint's error. A mint
 * presenting another mint's keyset never becomes usable, so it fails all three.
 */
const whenMintUnusable =
  (ctx: ReceiveContext, parsed: ReceivableToken, origin: Origin) =>
  (
    error: MintUnreachable | MintRejected,
  ): Effect.Effect<
    never,
    ReceiveDeferred | TokenAlreadyKnown | MintUnreachable | MintRejected
  > => {
    if (error._tag === "MintRejected" && error.keysetOwner !== undefined)
      return Effect.fail(error);
    switch (origin._tag) {
      case "fresh":
        return deferReceive(ctx, parsed, error, origin.automatic);
      case "deferred":
        return new ReceiveDeferred({
          mint: parsed.mint,
          operationId: origin.deferral.id,
          amount: parsed.amount,
        });
      case "replaced":
        return Effect.fail(error);
    }
  };

/**
 * Timing out interrupts the load, which evicts it from `WalletInstances`, so
 * the next receive at the mint starts a fresh load.
 */
const loadReceivingWallet = (
  ctx: ReceiveContext,
  parsed: ReceivableToken,
): Effect.Effect<LoadedWallet, MintUnreachable | MintRejected> =>
  ctx.instances
    .get(parsed.mint, parsed.unit)
    .pipe(answerWithin(parsed.mint, "loading the mint"));

const receiptOf = (
  transfer: StoredOperation,
  parsed: ReceivableToken,
  accepted: AcceptedToken,
): ReceiveReceipt =>
  new ReceiveReceipt({
    operationId: transfer.id,
    tokenText: accepted.tokenText,
    proofIds: accepted.proofIds,
    mint: parsed.mint,
    unit: parsed.unit,
    amount: accepted.amount,
  });

/**
 * The unfinished receive this one continues, from freshly loaded rows, and
 * the stored proofs carrying the token's secrets. Fails `TokenAlreadyKnown` when a transfer or a
 * stored proof already accounts for the text, or when another context
 * finished the replaced transfer or closed the retried deferral.
 */
const dedup = (
  ctx: ReceiveContext,
  parsed: ReceivableToken,
  decoded: DecodedToken,
  origin: Origin,
): Effect.Effect<
  {
    readonly reopened: StoredOperation | null;
    readonly proofs: ReadonlyArray<StoredProof>;
  },
  TokenAlreadyKnown
> =>
  Effect.gen(function* () {
    const operations = yield* ctx.operationStore.loadAll;
    const proofs = yield* storedProofsOf(ctx, decoded);
    if (
      origin._tag === "deferred" &&
      !operations.some(
        (operation) =>
          operation.id === origin.deferral.id && isPendingDeferral(operation),
      )
    ) {
      return yield* new TokenAlreadyKnown({
        operationId: origin.deferral.id,
      });
    }
    const replaced = replacedOf(origin);
    const reopened =
      findReopened(operations, parsed.tokenText, replaced) ?? null;
    if (replaced !== null && reopened === null) {
      return yield* new TokenAlreadyKnown({
        operationId: replaced.operation.id,
      });
    }
    const known = findKnown(
      operations,
      proofs,
      parsed.tokenText,
      reopened,
      decoded,
      isAutomatic(origin),
    );
    if (known !== null) return yield* known;
    return { reopened, proofs };
  });

/** A receive of the text now carries it: its pending deferral is `done`. */
const closeDeferralsOf = (
  ctx: ReceiveContext,
  tokenText: TokenText,
): Effect.Effect<void> =>
  Effect.flatMap(ctx.operationStore.loadAll, (operations) =>
    Effect.forEach(
      operations.filter(
        (operation) =>
          isPendingDeferral(operation) && operation.tokenText === tokenText,
      ),
      (deferral) =>
        patchOperation(ctx, deferral, { status: "done" }, DEFERRAL_REASON),
      { discard: true },
    ),
  );

/**
 * Writes the receive after a last dedup, since a receive of the text may
 * have synced in while the mint answered: inserts it, or reopens the
 * unfinished one, and hands the text's pending deferral over to it.
 */
const recordReceive = (
  ctx: ReceiveContext,
  parsed: ReceivableToken,
  decoded: DecodedToken,
  origin: Origin,
  reason: string,
): Effect.Effect<
  {
    readonly transfer: StoredOperation;
    readonly proofs: ReadonlyArray<StoredProof>;
  },
  TokenAlreadyKnown
> =>
  Effect.gen(function* () {
    const { reopened, proofs } = yield* dedup(ctx, parsed, decoded, origin);
    const transfer =
      reopened === null
        ? yield* insertNew(ctx, "receive", parsed, reason)
        : yield* reopen(ctx, reopened, reason);
    yield* closeDeferralsOf(ctx, parsed.tokenText);
    if (origin._tag === "deferred") yield* Ref.set(origin.recorded, true);
    return { transfer, proofs };
  });

const completeReceive = (
  ctx: ReceiveContext,
  transfer: StoredOperation,
  accepted: AcceptedToken,
  reason: string,
) =>
  Effect.flatMap(nowSeconds, (now) =>
    patchOperation(
      ctx,
      transfer,
      {
        status: "done",
        error: null,
        receivedAt: UnixSeconds.make(now),
        feePaid: NonNegativeAmount.make(
          Math.max(0, transfer.amount - accepted.amount),
        ),
        ...accepted.slot,
      },
      reason,
    ),
  );

const RECEIVE_LOCK_KEY_PREFIX = "linkshu.receiveLock.";

/**
 * Cross-context turns over a mint's receives. The counter lock alone would
 * not do: wallets loaded before and after a keyset rotation bind different
 * keysets, so two contexts would take different counter locks for one
 * token. Taken before the counter lock, never while holding one. Waiting
 * longer than 30 s fails with `CounterLockTimeout`, its `keysetId` null.
 */
export const withReceiveLock =
  (
    kv: KeyValueStoreService,
    { mint, unit }: { readonly mint: MintUrl; readonly unit: CurrencyUnit },
  ) =>
  <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E | CounterLockTimeout, R> =>
    withKeyLease(kv, RECEIVE_LOCK_KEY_PREFIX + encodeURIComponent(mint), {
      acquireTimeoutMs: 30_000,
      // Slower polling than the counter lock bounds a 30 s wait at 60 store calls.
      pollMs: 500,
    })(effect).pipe(
      Effect.catchTag(
        "LeaseLockTimeout",
        () => new CounterLockTimeout({ mint, unit, keysetId: null }),
      ),
    );

/**
 * Receiving a token is one call: extract and decode the text, dedup against
 * stored transfers and proofs, ask the mint whether the proofs are spent,
 * persist a `pending` receive, re-sign the proofs at the mint with
 * deterministic outputs (recovering counter collisions via targeted NUT-09
 * lookups), store them as `available`, and close the receive as `done` — or
 * `failed`, carrying the serialized error, so that pasting the text again
 * retries it.
 *
 * Everything after parsing runs under the mint's receive lock, so two
 * contexts receiving one token see each other's outcome whatever keyset
 * their wallets bind, and a mint's deferrals are read and written in turn;
 * dedup, writes and the swap run under the counter lock as well. Each swap
 * attempt persists its output slot on the transfer before it reaches the
 * mint: receiving the text of an unfinished receive resumes it, taking the
 * outputs from NUT-09 when the mint already signed them.
 *
 * A receive's id derives from its token text, so a device that has not
 * synced another device's `done` receive of the token would write over it.
 * Nothing is written until the mint has answered for every input: a spent
 * token fails `TokenAlreadySpent` unless the receive's own recorded attempt
 * spent it, a mint that cannot be loaded, refreshed or asked defers a fresh
 * token and leaves anything retried as it stood, and a token whose proofs
 * name no keyset of the mint fails `TokenParseFailed`. Writing the receive closes the text's pending deferral.
 *
 * Re-receiving (`replaced`) follows the same path over the replaced transfer
 * instead of a fresh one: a failed `receive` is retried in place; a `send`'s
 * handed-out proofs, ours to take back without asking, are marked `spent`
 * and the send `returned` only once the fresh proofs are stored, so funds are
 * never outside the store.
 */
const receiveParsed = (
  ctx: ReceiveContext,
  parsed: ReceivableToken,
  origin: Origin,
): Effect.Effect<ReceiveReceipt, ReceiveError> =>
  Effect.gen(function* () {
    const replaced = replacedOf(origin);
    const reason = replaced?.reason ?? "receive";
    const unusable = whenMintUnusable(ctx, parsed, origin);
    // The mint's keysets decide dedup (short v2 ids in v4 text) and the fee,
    // so a mint that will not load ends the receive before the swap.
    const wallet = yield* loadReceivingWallet(ctx, parsed).pipe(
      Effect.catch(unusable),
    );
    const decoded = yield* decodeInputs(wallet, parsed).pipe(
      Effect.catchTags({ MintUnreachable: unusable, MintRejected: unusable }),
    );
    const scope = yield* counterScopeFor(wallet, parsed).pipe(
      Effect.catch(unusable),
    );
    return yield* withCounterLock(
      ctx.kv,
      scope,
    )(
      Effect.gen(function* () {
        yield* dedup(ctx, parsed, decoded, origin);
        // A swap signs what is left after the mint's input fee. A token worth
        // no more than that fee has nothing to sign, and no wallet can redeem
        // it on its own, so it is refused before anything is recorded.
        const fee = inputFeeForProofs(wallet, decoded.proofs);
        if (parsed.amount <= fee) {
          return yield* new AmountConsumedByFee({
            mint: parsed.mint,
            amount: parsed.amount,
            fee: Amount.make(fee),
          });
        }
        const states =
          replaced?.operation.kind === "send"
            ? null
            : yield* inputStates(wallet, parsed.mint, decoded).pipe(
                Effect.catch(unusable),
              );
        if (states !== null && states.spent.size > 0) {
          // While the mint answered, a receive of this text may have synced in.
          const { reopened } = yield* dedup(ctx, parsed, decoded, origin);
          const finished =
            reopened === null
              ? null
              : yield* finishFromSlots(
                  ctx,
                  wallet,
                  parsed,
                  Effect.succeed(states.spent.size === decoded.proofs.length),
                  reopened,
                  reason,
                );
          if (finished === null || reopened === null) {
            return yield* new TokenAlreadySpent({ mint: parsed.mint });
          }
          yield* completeReceive(ctx, reopened, finished, reason);
          yield* closeDeferralsOf(ctx, parsed.tokenText);
          return receiptOf(reopened, parsed, finished);
        }

        const { transfer, proofs } = yield* recordReceive(
          ctx,
          parsed,
          decoded,
          origin,
          reason,
        );

        const accepted = yield* Effect.result(
          transfer.kind === "send"
            ? takeBack(
                ctx,
                wallet,
                scope,
                parsed,
                decoded.proofs,
                transfer,
                reason,
              )
            : // Unspent at the mint, so no earlier attempt of this receive
              // reached it; without NUT-07 the swap itself finds out.
              swapReceive(
                ctx,
                wallet,
                scope,
                parsed,
                decoded.proofs,
                transfer,
                reason,
              ),
        );
        if (Result.isFailure(accepted)) {
          const error = accepted.failure;
          if (transfer.kind === "receive") {
            yield* patchOperation(
              ctx,
              transfer,
              { status: "failed", error: encodeStoredError(error) },
              reason,
            );
          } else if (!isTransient(error)) {
            // Definitive knowledge about a handed-out token: spent means the
            // recipient claimed it; any other rejection is only recorded.
            const claimed = error._tag === "TokenAlreadySpent";
            if (claimed) {
              yield* setProofState(
                ctx,
                proofsOf(proofs, transfer),
                "spent",
                reason,
              );
            }
            yield* patchOperation(
              ctx,
              transfer,
              {
                ...(claimed ? { status: "done" } : {}),
                error: encodeStoredError(error),
              },
              reason,
            );
          }
          return yield* Effect.fail(error);
        }

        if (transfer.kind === "receive") {
          yield* completeReceive(ctx, transfer, accepted.success, reason);
        } else {
          yield* setProofState(
            ctx,
            proofsOf(proofs, transfer),
            "spent",
            reason,
          );
          yield* patchOperation(
            ctx,
            transfer,
            { status: "returned", error: null },
            reason,
          );
        }
        return receiptOf(transfer, parsed, accepted.success);
      }),
    );
  });

/** NUT codes for a keyset the mint does not know (any more) or no longer signs with. */
const isStaleKeyset = (error: ReceiveError): boolean =>
  error._tag === "MintRejected" &&
  (error.code === 12001 || error.code === 12002);

/**
 * `receiveParsed`, repeated once with the mint's current keysets when it
 * rotated the wallet's keyset out since the wallet was loaded. Taken outside
 * the counter lock, which is held per keyset.
 */
const receiveAcrossRotation = (
  ctx: ReceiveContext,
  parsed: ReceivableToken,
  origin: Origin,
): Effect.Effect<ReceiveReceipt, ReceiveError> =>
  receiveParsed(ctx, parsed, origin).pipe(
    Effect.catchIf(isStaleKeyset, () =>
      Effect.gen(function* () {
        const wallet = yield* loadReceivingWallet(ctx, parsed);
        yield* refreshKeysets(wallet, parsed.mint);
        // The first pass handed the deferral over to its receive.
        const handedOver =
          origin._tag === "deferred" && (yield* Ref.get(origin.recorded));
        return yield* receiveParsed(
          ctx,
          parsed,
          handedOver ? { _tag: "fresh", automatic: false } : origin,
        );
      }),
    ),
  );

/** Whether trying the same receive again may still bring the token in. */
const isWorthRetrying = (error: ReceiveError): boolean =>
  error._tag === "MintUnreachable" || error._tag === "CounterLockTimeout";

const receiveFrom = (
  ctx: ReceiveContext,
  text: string,
  origin: Origin,
): Effect.Effect<ReceiveReceipt, ReceiveError> =>
  Effect.flatMap(parseReceivable(text), (parsed) => {
    const locked = lockedAgainst(
      parsed.mint,
      parsed.tokenText,
      ctx.unlockingKey ?? null,
    );
    return locked === null
      ? receiveAcrossRotation(ctx, parsed, origin).pipe(
          Effect.tap(() => dropKept(ctx.kv, parsed.tokenText)),
          Effect.tapError((error) =>
            isWorthRetrying(error)
              ? Effect.void
              : dropKept(ctx.kv, parsed.tokenText),
          ),
          withReceiveLock(ctx.kv, parsed),
        )
      : Effect.flatMap(findKept(ctx.kv, parsed.tokenText), (kept) =>
          // Without the key no pass brings it in; one already swapped waits for its key.
          kept?.attempts.length === 0
            ? Effect.andThen(
                dropKept(ctx.kv, parsed.tokenText),
                Effect.fail(locked),
              )
            : Effect.fail(locked),
        );
  });

/** Receives pasted or message-borne text. */
export const receiveDraft = (
  ctx: ReceiveContext,
  draft: ReceiveDraft,
): Effect.Effect<ReceiveReceipt, ReceiveError> =>
  receiveFrom(ctx, draft.text, { _tag: "fresh", automatic: draft.automatic });

/** Takes back or retries `replaced` by receiving its text again. */
export const receiveReplaced = (
  ctx: ReceiveContext,
  text: string,
  replaced: ReplacedTransfer,
): Effect.Effect<ReceiveReceipt, ReceiveError> =>
  receiveFrom(ctx, text, { _tag: "replaced", replaced });

/**
 * Receives a pending deferral's text; `recorded` turns true once its
 * `receive` is written and the deferral handed over to it. Writes nothing
 * while the mint still cannot be used, and never inserts or reopens the
 * deferral.
 */
export const receiveDeferred = (
  ctx: ReceiveContext,
  deferral: DeferredOperation,
  recorded: Ref.Ref<boolean>,
): Effect.Effect<ReceiveReceipt, ReceiveError> =>
  receiveFrom(ctx, deferral.tokenText, {
    _tag: "deferred",
    deferral,
    recorded,
  });
