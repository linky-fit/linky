import type { OperationId, StoredProof } from "@linky-fit/linkshu";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import React from "react";
import {
  formatMintHost,
  normalizeMintUrl,
} from "@linky-fit/linky-core/utils/mint";
import { MAIN_MINT_URL } from "../../../utils/mint";
import {
  isShownDeferredReceive,
  receivedTokenProofs,
  sentTokenClaims,
  takenTokenProofs,
} from "@linky-fit/linky-core/lib/cashuTransfers";
import { getCashuTokenMessageInfo } from "@linky-fit/linky-core/lib/tokenMessageInfo";
import {
  visibleWalletBalances,
  withoutHiddenTestMints,
} from "@linky-fit/linky-core/lib/testMintGate";
import {
  emptyReadModel,
  operationProofsAtom,
  pendingSendsSpentProofsAtom,
  walletReadModelAtom,
} from "@linky-fit/linky-core/state/linkshu/readModel";
import { allowTestMintsAtom } from "@linky-fit/linky-core/state/session/settings";
import { defaultMintAtom } from "@linky-fit/linky-core/state/wallet/defaultMint";
import { planDefaultMintMove } from "@linky-fit/linky-core/state/wallet/moveFunds";
import { walletOpRunningAtom } from "@linky-fit/linky-core/state/wallet/opQueue";
import { useTranslation } from "../shell";

/** The wallet inventory read model, with test mints hidden unless allowed. */
export const useWalletInventory = () => {
  const allowTestMints = useAtomValue(allowTestMintsAtom);
  const readModel = Option.getOrNull(
    AsyncResult.value(useAtomValue(walletReadModelAtom)),
  );
  const model = readModel ?? emptyReadModel;

  const balances = React.useMemo(
    () => visibleWalletBalances(model.balances, allowTestMints),
    [allowTestMints, model.balances],
  );
  const proofs = React.useMemo(
    () => withoutHiddenTestMints(model.unspentProofs, allowTestMints),
    [allowTestMints, model.unspentProofs],
  );
  const deferredReceives = React.useMemo(
    () =>
      withoutHiddenTestMints(
        // Linky is sat-only: a non-sat deferral is neither shown nor
        // discardable here, yet it still keeps its mint known.
        model.operations.filter(isShownDeferredReceive),
        allowTestMints,
      ),
    [allowTestMints, model.operations],
  );

  return {
    /** Every unspent proof, test mints included; backups must not lose hidden funds. */
    unspentProofs: model.unspentProofs,
    balances,
    /** Sat tokens kept for an unreachable mint, without hidden test mints. */
    deferredReceives,
    /** True once the first inventory read answered; false shows as an empty wallet. */
    loaded: readModel !== null,
    operations: model.operations,
    proofs,
    transfers: model.transfers,
  };
};

const NO_PROOFS: ReadonlyArray<StoredProof> = [];

/** One operation's proofs, spent ones included; empty until read. */
export const useOperationProofs = (
  operationId: OperationId,
): ReadonlyArray<StoredProof> =>
  Option.getOrElse(
    AsyncResult.value(useAtomValue(operationProofsAtom(operationId))),
    () => NO_PROOFS,
  );

/** The spent proofs of the sends the tokens screen lists. */
export const usePendingSendsSpentProofs = (): ReadonlyArray<StoredProof> =>
  Option.getOrElse(
    AsyncResult.value(useAtomValue(pendingSendsSpentProofsAtom)),
    () => NO_PROOFS,
  );

/** What the wallet can spend, and whether a move into the default mint would cover more. */
export const useWalletBalance = () => {
  const { t } = useTranslation();
  const { balances } = useWalletInventory();
  const defaultMintUrl = useAtomValue(defaultMintAtom);
  const walletOpRunning = useAtomValue(walletOpRunningAtom);

  const paymentMintMeltPlan = React.useMemo(
    () => planDefaultMintMove(balances.perMint, defaultMintUrl, MAIN_MINT_URL),
    [balances.perMint, defaultMintUrl],
  );
  const mainMint = normalizeMintUrl(defaultMintUrl ?? MAIN_MINT_URL);
  const cashuBalance: number = balances.spendable;
  const cashuTotalBalance: number = balances.total;

  return {
    canPayWithCashu: cashuBalance > 0,
    cashuBalance,
    cashuBalanceAfterMelt: Math.max(
      cashuBalance,
      paymentMintMeltPlan?.maxBalanceAfterMove ?? 0,
    ),
    cashuHasMultipleAcceptedMints:
      new Set(balances.perMint.map(({ mint }) => normalizeMintUrl(mint))).size >
      1,
    cashuIsBusy: walletOpRunning,
    cashuMeltToMainMintButtonLabel:
      mainMint && paymentMintMeltPlan
        ? t("cashuMeltToMainMint").replace("{mint}", formatMintHost(mainMint))
        : null,
    cashuTotalBalance,
    mintBalances: balances.perMint,
  };
};

/** What a token in a message is worth and what the wallet knows about it. */
export const useCashuTokenMessageInfo = () => {
  const allowTestMints = useAtomValue(allowTestMintsAtom);
  const { unspentProofs, operations, transfers } = useWalletInventory();
  const takenProofs = React.useMemo(
    () => takenTokenProofs(transfers, operations),
    [operations, transfers],
  );
  const sentClaims = React.useMemo(
    () => sentTokenClaims(transfers, unspentProofs),
    [unspentProofs, transfers],
  );
  const receivedProofs = React.useMemo(
    () => receivedTokenProofs(transfers),
    [transfers],
  );
  return React.useCallback(
    (text: string) =>
      getCashuTokenMessageInfo(
        text,
        takenProofs,
        allowTestMints,
        sentClaims,
        receivedProofs,
      ),
    [allowTestMints, takenProofs, sentClaims, receivedProofs],
  );
};
