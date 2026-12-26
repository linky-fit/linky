import { OutputData } from "@cashu/cashu-ts";
import { Effect, Result, Schema } from "effect";
import { CounterLockTimeout, MintUnreachable } from "../../domain/errors";
import type { MintRejected } from "../../domain/errors";
import type { P2pkPubkey } from "../../domain/p2pk";
import type { KeysetId, MintUrl } from "../../domain/primitives";
import { answerWithin } from "../../internal/answerWithin";
import { FastOutputData } from "../../internal/fastUnblind";
import { withKeyLease } from "../../internal/lease";
import {
  checkProofStates,
  spentSecrets,
  unspentProofs,
} from "../../internal/proofStates";
import { restoreOutputs } from "../../internal/restoreOutputs";
import { sat } from "../../internal/units";
import { classifyMintError } from "../../mint/internal/WalletInstances";
import type { LoadedWallet } from "../../mint/internal/WalletInstances";
import type { KeyValueStoreService } from "../../ports/KeyValueStore";
import type { Proof } from "../../token/domain";

/**
 * The outputs of a send locked to a key have random secrets no seed derives,
 * so they are stored before the swap leaves and removed once its token is
 * booked. A stored record means an earlier send of this amount to this key was
 * never handed over: the next one takes its token when the mint signed it, and
 * otherwise swaps for the same outputs, which a mint signs only once. However
 * late the first request runs, one payment is made.
 */

export const LOCKED_SEND_KEY_PREFIX = "linkshu.lockedSend.";
const LOCKED_SEND_LOCK_KEY_PREFIX = "linkshu.lockedSendLock.";

export interface LockedSendRef {
  readonly mint: MintUrl;
  readonly lockTo: P2pkPubkey;
  /** As drafted: a fee added to it changes when the mint rotates its keyset. */
  readonly amount: number;
  readonly includeRecipientFee: boolean;
}

const LockedSend = Schema.fromJsonString(
  Schema.Struct({
    memo: Schema.NullOr(Schema.String),
    /** cashu-ts's `SerializedOutputData`. */
    outputs: Schema.NonEmptyArray(
      Schema.Struct({
        blindedMessage: Schema.Struct({
          amount: Schema.String,
          id: Schema.String,
          B_: Schema.String,
        }),
        blindingFactor: Schema.String,
        secret: Schema.String,
      }),
    ),
  }),
);
const encodeLockedSend = Schema.encodeUnknownEffect(LockedSend);
const decodeLockedSend = Schema.decodeUnknownOption(LockedSend);

const suffixOf = (ref: LockedSendRef): string =>
  [ref.mint, ref.lockTo, String(ref.amount), String(ref.includeRecipientFee)]
    .map(encodeURIComponent)
    .join(".");

const keyOf = (ref: LockedSendRef): string =>
  LOCKED_SEND_KEY_PREFIX + suffixOf(ref);

/** One send per record at a time. Taken before the counter lock. */
export const withLockedSendTurn =
  (kv: KeyValueStoreService, ref: LockedSendRef) =>
  <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E | CounterLockTimeout, R> =>
    withKeyLease(kv, LOCKED_SEND_LOCK_KEY_PREFIX + suffixOf(ref), {
      acquireTimeoutMs: 30_000,
      pollMs: 500,
    })(effect).pipe(
      Effect.catchTag(
        "LeaseLockTimeout",
        () =>
          new CounterLockTimeout({ mint: ref.mint, unit: sat, keysetId: null }),
      ),
    );

type EarlierSend =
  | { readonly _tag: "None" }
  /** Its outputs, worth `amount`, are not signed; swap for these. */
  | {
      readonly _tag: "Unsigned";
      readonly outputs: ReadonlyArray<OutputData>;
      readonly amount: number;
    }
  /** Its token exists and nobody has it. */
  | {
      readonly _tag: "Signed";
      readonly memo: string | null;
      readonly proofs: ReadonlyArray<Proof>;
    };

const NONE: EarlierSend = { _tag: "None" };

const unaccounted = (mint: MintUrl): MintUnreachable =>
  new MintUnreachable({
    mint,
    detail: "the mint did not account for an earlier locked send",
  });

/** Asks the mint what became of an earlier send that was never handed over. */
export const earlierLockedSend = (
  kv: KeyValueStoreService,
  wallet: LoadedWallet,
  ref: LockedSendRef,
  keysetId: KeysetId,
): Effect.Effect<EarlierSend, MintUnreachable | MintRejected> =>
  Effect.gen(function* () {
    const stored = decodeLockedSend(yield* kv.get(keyOf(ref)));
    if (stored._tag === "None") return NONE;
    const outputs = stored.value.outputs.map((output) =>
      FastOutputData.from(OutputData.deserialize(output)),
    );
    const unsigned: EarlierSend = {
      _tag: "Unsigned",
      outputs,
      amount: OutputData.sumOutputAmounts(outputs).toNumber(),
    };
    const current = outputs.every(
      (output) => output.blindedMessage.id === keysetId,
    );
    const restored = yield* Effect.result(
      restoreOutputs(wallet, ref.mint, outputs).pipe(
        answerWithin(ref.mint, "restoring a locked send"),
      ),
    );
    if (Result.isFailure(restored)) {
      // Swapping for the same outputs is safe without knowing; replacing them is not.
      return current && restored.failure._tag === "MintRejected"
        ? unsigned
        : yield* restored.failure;
    }
    const proofs = restored.success;
    if (proofs.length === 0) {
      if (current) return unsigned;
      const signable = wallet.keyChain
        .getKeysets()
        .some(
          ({ id, isActive }) =>
            isActive &&
            outputs.some((output) => output.blindedMessage.id === id),
        );
      // A mint signs nothing on a rotated-out keyset, so its outputs are dead.
      return signable ? yield* unaccounted(ref.mint) : NONE;
    }
    const states = yield* checkProofStates(wallet, ref.mint, proofs);
    if (spentSecrets(proofs, states).size > 0) return NONE;
    if (
      proofs.length < outputs.length ||
      unspentProofs(proofs, states).length < proofs.length
    ) {
      return yield* unaccounted(ref.mint);
    }
    return { _tag: "Signed", memo: stored.value.memo, proofs };
  });

/** Outputs worth `amount` for `ref`, stored before a swap may use them. */
export const storeLockedOutputs = (
  kv: KeyValueStoreService,
  wallet: LoadedWallet,
  ref: LockedSendRef,
  keysetId: KeysetId,
  amount: number,
  memo: string | null,
  earlier: ReadonlyArray<OutputData> | null,
): Effect.Effect<ReadonlyArray<OutputData>, MintUnreachable | MintRejected> =>
  Effect.gen(function* () {
    const outputs =
      earlier ??
      (yield* Effect.tryPromise({
        try: async () =>
          OutputData.createP2PKData(
            { pubkey: ref.lockTo },
            amount,
            await wallet.keyChain.ensureKeysetKeys(keysetId),
          ).map(FastOutputData.from),
        catch: (error) => classifyMintError(ref.mint, error),
      }));
    const record = yield* Effect.orDie(
      encodeLockedSend({ memo, outputs: outputs.map(OutputData.serialize) }),
    );
    yield* kv.set(keyOf(ref), record);
    return outputs;
  });

export const forgetLockedSend = (
  kv: KeyValueStoreService,
  ref: LockedSendRef,
): Effect.Effect<void> => kv.remove(keyOf(ref));
