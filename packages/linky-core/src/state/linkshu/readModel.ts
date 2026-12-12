import * as L from "@linky-fit/linkshu";
import { Cause, Effect } from "effect";
import { Atom } from "effect/reactivity";
import { pendingTokenTransfers } from "../../lib/pendingTokenTransfers";
import { changesAtom } from "../session/live";
import { walletRepositoryAtom } from "../session/store";
import { linkshuRuntimeAtom } from "./runtime";
export const emptyReadModel: {
  readonly balances: L.WalletBalances;
  readonly unspentProofs: ReadonlyArray<L.StoredProof>;
  readonly operations: ReadonlyArray<L.StoredOperation>;
  readonly transfers: ReadonlyArray<L.TokenTransfer>;
} = {
  balances: new L.WalletBalances({
    total: L.NonNegativeAmount.make(0),
    spendable: L.NonNegativeAmount.make(0),
    perMint: [],
  }),
  unspentProofs: [],
  operations: [],
  transfers: [],
};
const walletChangesAtom = changesAtom(walletRepositoryAtom, (w) => w.subscribe);
const opChangesAtom = Atom.family((id: L.OperationId) =>
  changesAtom(
    walletRepositoryAtom,
    (w) => (fn) => w.subscribeOperations([id], fn),
  ),
);
const warn = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
  eff.pipe(
    Effect.tapCause((c) =>
      Cause.hasInterruptsOnly(c)
        ? Effect.void
        : Effect.sync(() =>
            console.warn("[linky] linkshu wallet read failed", c),
          ),
    ),
  );
export const walletReadModelAtom = Atom.keepAlive(
  linkshuRuntimeAtom.atom((get) =>
    Effect.gen(function* () {
      get(walletChangesAtom);
      return yield* (yield* L.Tokens).snapshot;
    }).pipe(warn),
  ),
);
export const operationProofsAtom = Atom.family((id: L.OperationId) =>
  linkshuRuntimeAtom.atom((get) =>
    Effect.gen(function* () {
      get(opChangesAtom(id));
      return yield* (yield* L.Tokens).proofsOf(id);
    }).pipe(warn),
  ),
);
export const pendingSendsSpentProofsAtom = linkshuRuntimeAtom.atom((get) =>
  Effect.gen(function* () {
    const model = yield* get.result(walletReadModelAtom);
    const tokens = yield* L.Tokens;
    const sends = pendingTokenTransfers(model.transfers, model.unspentProofs);
    for (const s of sends) get(opChangesAtom(s.id));
    const linked = yield* Effect.forEach(sends, (s) => tokens.proofsOf(s.id));
    return linked.flat().filter((p) => p.state === "spent");
  }).pipe(warn),
);
