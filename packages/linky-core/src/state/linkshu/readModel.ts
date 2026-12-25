import {
  NonNegativeAmount,
  Tokens,
  WalletBalances,
  type OperationId,
  type StoredOperation,
  type StoredProof,
  type TokenTransfer,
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

/** The wallet inventory through linkshu `Tokens`, re-read whenever the wallet repository reports a change; it first answers once a restore brought all of it. */
export const walletReadModelAtom = Atom.keepAlive(
  linkshuRuntimeAtom.atom((get) =>
    Effect.gen(function* () {
      get(walletChangesAtom);
      return yield* (yield* Tokens).snapshot;
    }).pipe(warnOnFailure),
  ),
);

/** How long a restoring wallet may keep its balance back before it shows what arrived so far. */
const RESTORE_NOTICE = "15 seconds";

const restoreNoticeAtom = Atom.keepAlive(
  Atom.make(Effect.sleep(RESTORE_NOTICE)),
);

/** The proofs that arrived so far, once a restore has taken `RESTORE_NOTICE`; the read model above waits for all of them. */
export const arrivedProofsAtom = Atom.make((get) =>
  Effect.gen(function* () {
    yield* get.result(restoreNoticeAtom);
    get(walletChangesAtom);
    return yield* (yield* get.result(walletRepositoryAtom)).arrivedProofs;
  }),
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
