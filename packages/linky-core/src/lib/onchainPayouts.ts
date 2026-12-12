import type { OnchainTransferId } from "@linky-fit/linksync";
import { findPayout, type EsploraClient } from "@linky-fit/onchain-transfer";
import { Effect, Result } from "effect";
import type { OnchainTransferView } from "./onchainTransfers";

type PayoutCheck =
  | { readonly _tag: "found"; readonly txid: string }
  | { readonly _tag: "notFound" }
  | { readonly _tag: "failed"; readonly message: string };

export const checkOnchainPayouts = (
  transfers: readonly OnchainTransferView[],
  payoutAddress: string,
  esplora: EsploraClient,
): Effect.Effect<
  ReadonlyArray<{ readonly id: OnchainTransferId; readonly check: PayoutCheck }>
> =>
  Effect.gen(function* () {
    const awaiting = transfers
      .filter(
        (t) =>
          t.direction === "send" &&
          t.phase === "sent" &&
          t.payoutAddress === payoutAddress,
      )
      .sort((a, b) => a.createdAtSec - b.createdAtSec);
    if (!awaiting.length) return [];
    const txs = yield* Effect.result(
      esplora.addressTransactions(payoutAddress),
    );
    if (Result.isFailure(txs)) {
      const message = txs.failure.message;
      return awaiting.map(({ id }) => ({
        id,
        check: { _tag: "failed", message } as const,
      }));
    }
    const claimed = new Set(
      transfers.flatMap((t) =>
        t.direction === "send"
          ? [t.update?.txid, t.foundPayoutTxid].filter((x) => x != null)
          : [],
      ),
    );
    return awaiting.map(({ id, amount, createdAtSec }) => {
      const txid = findPayout({
        transactions: txs.success,
        payoutAddress,
        amount,
        notBeforeSec: createdAtSec,
        claimedTxids: claimed,
      });
      if (txid === null) return { id, check: { _tag: "notFound" } as const };
      claimed.add(txid);
      return { id, check: { _tag: "found", txid } as const };
    });
  });
