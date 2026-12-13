import type { OnchainTransferId } from "@linky-fit/linksync";
import { findPayout, type EsploraClient } from "@linky-fit/onchain-transfer";
import { Effect, Result } from "effect";
import type { OnchainTransferView } from "./onchainTransfers";
type Check =
  | { readonly _tag: "found"; readonly txid: string }
  | { readonly _tag: "notFound" }
  | { readonly _tag: "failed"; readonly message: string };
export const checkOnchainPayouts = (
  transfers: readonly OnchainTransferView[],
  addr: string,
  esplora: EsploraClient,
): Effect.Effect<
  ReadonlyArray<{ readonly id: OnchainTransferId; readonly check: Check }>
> =>
  Effect.gen(function* () {
    const wait = transfers
      .filter(
        (t) =>
          t.direction === "send" &&
          t.phase === "sent" &&
          t.payoutAddress === addr,
      )
      .sort((a, b) => a.createdAtSec - b.createdAtSec);
    if (!wait.length) return [];
    const txs = yield* Effect.result(esplora.addressTransactions(addr));
    if (Result.isFailure(txs)) {
      const message = txs.failure.message;
      return wait.map(({ id }) => ({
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
    return wait.map(({ id, amount, createdAtSec }) => {
      const txid = findPayout({
        transactions: txs.success,
        payoutAddress: addr,
        amount,
        notBeforeSec: createdAtSec,
        claimedTxids: claimed,
      });
      if (txid === null) return { id, check: { _tag: "notFound" } as const };
      claimed.add(txid);
      return { id, check: { _tag: "found", txid } as const };
    });
  });
