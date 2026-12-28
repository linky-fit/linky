import type {
  StoredOperation,
  StoredProof,
  TokenTransfer,
} from "@linky-fit/linkshu";
import {
  isStoredCashuErrorTransient,
  isStoredRejectionWithoutVerdict,
} from "./cashuStoredError";
import { tokenProofsKey } from "./tokenText";

/** A transfer the user is still waiting on: something can still happen to it. */
export const isOpenTransfer = (transfer: TokenTransfer): boolean =>
  transfer.kind === "send"
    ? transfer.status === "issued" ||
      transfer.status === "pending" ||
      transfer.status === "externalized"
    : transfer.status === "pending" || transfer.status === "failed";

/** Transfers whose funds can still come back into the wallet. */
export const canReturnTransfer = isOpenTransfer;

/** A sent token shown as a QR or link, waiting for its recipient. */
export const isIssuedTransfer = (transfer: TokenTransfer): boolean =>
  transfer.kind === "send" && transfer.status === "issued";

/** A token kept because its mint could not be used; linkshu retries it. */
export const isPendingDeferredReceive = (operation: StoredOperation): boolean =>
  operation.kind === "deferredReceive" && operation.status === "pending";

/** A pending deferral the wallet shows; its amount is summed and shown as sat. */
export const isShownDeferredReceive = (operation: StoredOperation): boolean =>
  isPendingDeferredReceive(operation) && operation.unit === "sat";

/**
 * A receive a reload or crash cut short, or whose swap got no verdict from
 * the mint (`failed` with a transient error, or with a rejection an older
 * release recorded for one); receiving its text again resumes it.
 */
export const isInterruptedReceive = (transfer: TokenTransfer): boolean =>
  transfer.kind === "receive" &&
  (transfer.status === "pending" ||
    (transfer.status === "failed" &&
      (isStoredCashuErrorTransient(transfer.error) ||
        isStoredRejectionWithoutVerdict(transfer.error))));

/**
 * Tokens, by `tokenProofsKey`, a chat message shows as taken, which
 * auto-accept skips: those of transfers and of deferred receives, pending or
 * closed, unless a receive of the token is still to be resumed.
 */
export const takenTokenProofs = (
  transfers: ReadonlyArray<TokenTransfer>,
  operations: ReadonlyArray<StoredOperation>,
): ReadonlySet<string> => {
  const resumable = new Set(
    transfers
      .filter(isInterruptedReceive)
      .map((transfer) => tokenProofsKey(transfer.tokenText)),
  );
  return new Set(
    [
      ...transfers.map((transfer) => transfer.tokenText),
      ...operations
        .filter((operation) => operation.kind === "deferredReceive")
        .flatMap((operation) =>
          operation.tokenText === null ? [] : [operation.tokenText],
        ),
    ].flatMap((text) => {
      const key = tokenProofsKey(text);
      return key === null || resumable.has(key) ? [] : [key];
    }),
  );
};

/** Tokens, by `tokenProofsKey`, the wallet received into its balance. */
export const receivedTokenProofs = (
  transfers: ReadonlyArray<TokenTransfer>,
): ReadonlySet<string> =>
  new Set(
    transfers.flatMap((transfer) => {
      const key =
        transfer.kind === "receive" && transfer.status === "done"
          ? tokenProofsKey(transfer.tokenText)
          : null;
      return key === null ? [] : [key];
    }),
  );

/**
 * The wallet's own sends by `tokenProofsKey`: true once the recipient claimed
 * it, i.e. the send closed `done` and none of its proofs is still unspent.
 * A send closed by `forget` keeps its handed-out proofs and stays unclaimed;
 * a returned send's proofs were spent by the wallet itself.
 */
export const sentTokenClaims = (
  transfers: ReadonlyArray<TokenTransfer>,
  unspentProofs: ReadonlyArray<StoredProof>,
): ReadonlyMap<string, boolean> => {
  const outstanding = new Set(
    unspentProofs.flatMap((proof) =>
      proof.operationId === null ? [] : [proof.operationId],
    ),
  );
  const claims = new Map<string, boolean>();
  for (const transfer of transfers) {
    if (transfer.kind !== "send") continue;
    const key = tokenProofsKey(transfer.tokenText);
    if (key === null) continue;
    claims.set(
      key,
      transfer.status === "done" && !outstanding.has(transfer.id),
    );
  }
  return claims;
};
