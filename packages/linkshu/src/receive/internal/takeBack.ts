import { Effect } from "effect";
import type { OperationId } from "../../domain/primitives";
import type {
  OperationStatus,
  StoredOperation,
} from "../../ports/OperationStore";
import type { StoredProof } from "../../ports/ProofStore";
import { restoreLatestAttempt } from "./acceptFlow";
import type { ReceiveContext } from "./acceptFlow";

/** Statuses of a send whose token somebody may still claim. */
const OPEN_SEND_STATUSES: ReadonlyArray<OperationStatus> = [
  "issued",
  "pending",
  "externalized",
];

type TakeBackContext = Pick<
  ReceiveContext,
  "inspector" | "instances" | "operationStore" | "proofStore"
>;

/** What the mint says about a send's recorded take-back; null when it can't tell. */
const wasTakenBack = (
  ctx: TakeBackContext,
  send: StoredOperation,
): Effect.Effect<boolean | null> =>
  Effect.gen(function* () {
    const wallet = yield* ctx.instances.get(send.mint, send.unit);
    return (yield* restoreLatestAttempt(ctx, wallet, send)).length > 0;
  }).pipe(Effect.orElseSucceed(() => null));

/**
 * Splits proofs the mint reports spent: `claimed` were spent by the token's
 * recipient, while those of `takenBack` sends were spent by this wallet's own
 * `returnToWallet`, whose answer was lost and which must still book them. Proofs
 * the mint could not attribute are in neither. `openSends` are the sends that
 * were still open once the mint had answered.
 */
export const attributeSpent = (
  ctx: TakeBackContext,
  spent: ReadonlyArray<StoredProof>,
): Effect.Effect<{
  readonly claimed: ReadonlyArray<StoredProof>;
  readonly takenBack: ReadonlyArray<OperationId>;
  readonly openSends: ReadonlyArray<StoredOperation>;
}> =>
  Effect.gen(function* () {
    // Read after the mint answered: a take-back records its attempt before asking.
    const openSends = (yield* ctx.operationStore.loadAll).filter(
      ({ kind, status }) =>
        kind === "send" && OPEN_SEND_STATUSES.includes(status),
    );
    const attempted = openSends.filter(
      (operation) =>
        operation.counter !== null &&
        spent.some((proof) => proof.operationId === operation.id),
    );
    const answers = new Map<OperationId | null, boolean | null>();
    for (const send of attempted) {
      answers.set(send.id, yield* wasTakenBack(ctx, send));
    }
    return {
      claimed: spent.filter(
        ({ operationId }) =>
          !answers.has(operationId) || answers.get(operationId) === false,
      ),
      takenBack: attempted
        .filter(({ id }) => answers.get(id) === true)
        .map(({ id }) => id),
      openSends,
    };
  });
