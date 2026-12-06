import {
  MintBalance,
  NonNegativeAmount,
  Tokens,
  TokenTransfer,
  WalletBalances,
  type MintUrl,
  type OperationId,
  type StoredOperation,
  type StoredProof,
} from "@linky-fit/linkshu";
import { Cause, Effect } from "effect";
import { Atom } from "effect/reactivity";
import { pendingTokenTransfers } from "../../lib/pendingTokenTransfers";
import { changesAtom } from "../session/live";
import { walletRepositoryAtom } from "../session/store";
import { linkshuRuntimeAtom } from "./runtime";

export interface LinkshuReadModel {
  readonly balances: WalletBalances;
  /** The working set: every proof not yet spent. */
  readonly unspentProofs: ReadonlyArray<StoredProof>;
  readonly operations: ReadonlyArray<StoredOperation>;
  readonly transfers: ReadonlyArray<TokenTransfer>;
}

export const emptyReadModel: LinkshuReadModel = {
  balances: new WalletBalances({
    total: NonNegativeAmount.make(0),
    spendable: NonNegativeAmount.make(0),
    perMint: [],
  }),
  unspentProofs: [],
  operations: [],
  transfers: [],
};

const walletChangesAtom = changesAtom(
  walletRepositoryAtom,
  (wallet) => wallet.subscribe,
);

/** Spent-only changes too, which the unspent subscription above misses. */
const operationChangesAtom = Atom.family((operationId: OperationId) =>
  changesAtom(
    walletRepositoryAtom,
    (wallet) => (listener) =>
      wallet.subscribeOperations([operationId], listener),
  ),
);

const warnOnFailure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.void
        : Effect.sync(() =>
            console.warn("[linky] linkshu wallet read failed", cause),
          ),
    ),
  );

const balancesFromUnspent = (
  proofs: ReadonlyArray<StoredProof>,
): WalletBalances => {
  const perMint = new Map<MintUrl, number>();
  for (const proof of proofs) {
    if (proof.state !== "available") continue;
    perMint.set(proof.mint, (perMint.get(proof.mint) ?? 0) + proof.amount);
  }
  const amounts = [...perMint.values()];
  return new WalletBalances({
    total: NonNegativeAmount.make(amounts.reduce((a, b) => a + b, 0)),
    spendable: NonNegativeAmount.make(Math.max(0, ...amounts)),
    perMint: [...perMint].map(
      ([mint, amount]) =>
        new MintBalance({ mint, amount: NonNegativeAmount.make(amount) }),
    ),
  });
};

const transfersFromOperations = (
  operations: ReadonlyArray<StoredOperation>,
): ReadonlyArray<TokenTransfer> => {
  const result: TokenTransfer[] = [];
  for (const op of operations) {
    if ((op.kind !== "send" && op.kind !== "receive") || op.tokenText === null)
      continue;
    result.push(
      new TokenTransfer({
        id: op.id,
        kind: op.kind,
        status: op.status,
        tokenText: op.tokenText,
        mint: op.mint,
        unit: op.unit,
        amount: op.amount,
        error: op.error,
        createdAt: op.createdAt,
      }),
    );
  }
  return result;
};

/** The wallet inventory through linkshu `Tokens`, re-read whenever the wallet repository reports a change. */
export const walletReadModelAtom = Atom.keepAlive(
  linkshuRuntimeAtom.atom((get) =>
    Effect.gen(function* () {
      get(walletChangesAtom);
      const tokens = yield* Tokens;
      // Read proofs and operations once each instead of four store scans.
      const unspentProofs = yield* tokens.unspentProofs;
      const operations = yield* tokens.operations;
      return {
        balances: balancesFromUnspent(unspentProofs),
        unspentProofs,
        operations,
        transfers: transfersFromOperations(operations),
      } satisfies LinkshuReadModel;
    }).pipe(warnOnFailure),
  ),
);

/** One operation's proofs, spent ones included, for the screen showing it. */
export const operationProofsAtom = Atom.family((operationId: OperationId) =>
  linkshuRuntimeAtom.atom((get) =>
    Effect.gen(function* () {
      get(operationChangesAtom(operationId));
      return yield* (yield* Tokens).proofsOf(operationId);
    }).pipe(warnOnFailure),
  ),
);

/** The spent proofs of the sends the tokens screen lists, which the working set leaves out. */
export const pendingSendsSpentProofsAtom = linkshuRuntimeAtom.atom((get) =>
  Effect.gen(function* () {
    const model = yield* get.result(walletReadModelAtom);
    const tokens = yield* Tokens;
    const sends = pendingTokenTransfers(model.transfers, model.unspentProofs);
    for (const send of sends) get(operationChangesAtom(send.id));
    const linked = yield* Effect.forEach(sends, (send) =>
      tokens.proofsOf(send.id),
    );
    return linked.flat().filter((proof) => proof.state === "spent");
  }).pipe(warnOnFailure),
);
