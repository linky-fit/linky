import type { OperationId, StoredProof } from "@linky-fit/linkshu";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import React from "react";
import { formatMintHost, normalizeMintUrl } from "../../utils/mint";
import {
  isShownDeferredReceive,
  receivedTokenProofs,
  sentTokenClaims,
  takenTokenProofs,
} from "../../lib/cashuTransfers";
import { getCashuTokenMessageInfo } from "../../lib/tokenMessageInfo";
import {
  visibleWalletBalances,
  withoutHiddenTestMints,
} from "../../lib/testMintGate";
import {
  emptyReadModel,
  operationProofsAtom,
  pendingSendsSpentProofsAtom,
  restoreWaitOverAtom,
  walletReadModelAtom,
} from "../../state/linkshu/readModel";
import { allowTestMintsAtom } from "../../state/session/settings";
import { trustedMintsAtom } from "../../state/wallet/mintTrust";
import { untrustedReceiptsAtom } from "../../state/wallet/untrustedReceipts";
import { tokenProofsKey } from "../../lib/tokenText";
import { defaultMintAtom } from "../../state/wallet/defaultMint";
import { planDefaultMintMove } from "../../state/wallet/moveFunds";
import { walletOpRunningAtom } from "../../state/wallet/opQueue";
import { useTranslation } from "../shell";

const useWalletReadModel = () =>
  Option.getOrNull(AsyncResult.value(useAtomValue(walletReadModelAtom)));

export const useWalletWhole = () => useWalletReadModel()?.whole ?? false;

/** The wallet inventory read model, with test mints hidden unless allowed. */
export const useWalletInventory = () => {
  const allowTestMints = useAtomValue(allowTestMintsAtom);
  const readModel = useWalletReadModel();
  const model = readModel ?? emptyReadModel;
  const waitOver = AsyncResult.isSuccess(useAtomValue(restoreWaitOverAtom));

  const trusted = useAtomValue(trustedMintsAtom);
  const balances = React.useMemo(
    () => visibleWalletBalances(model.balances, allowTestMints, trusted),
    [allowTestMints, model.balances, trusted],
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
    /** True once the first inventory read answered, which a restore delays by up to 15 seconds; false shows as an empty wallet. */
    loaded: model.whole || (readModel !== null && waitOver),
    operations: model.operations,
    proofs,
    transfers: model.transfers,
    /** False while a restore has not brought the whole wallet yet. */
    whole: model.whole,
  };
};

type WalletInventory = ReturnType<typeof useWalletInventory>;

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

/**
 * What the wallet can spend, and whether a move into the default mint would
 * cover more.
 */
export const useWalletBalance = () => useWalletBalanceOf(useWalletInventory());

/** `useWalletBalance` over an inventory the caller already reads. */
export const useWalletBalanceOf = ({ balances }: WalletInventory) => {
  const { t } = useTranslation();
  const defaultMintUrl = useAtomValue(defaultMintAtom);
  const walletOpRunning = useAtomValue(walletOpRunningAtom);

  const paymentMintMeltPlan = React.useMemo(
    () => planDefaultMintMove(balances.perMint, defaultMintUrl),
    [balances.perMint, defaultMintUrl],
  );
  const mainMint = normalizeMintUrl(defaultMintUrl);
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
export const useCashuTokenMessageInfo = () =>
  useCashuTokenMessageInfoOf(useWalletInventory());

/** `useCashuTokenMessageInfo` over an inventory the caller already reads. */
export const useCashuTokenMessageInfoOf = ({
  unspentProofs,
  operations,
  transfers,
}: WalletInventory) => {
  const allowTestMints = useAtomValue(allowTestMintsAtom);
  const { byToken } = useAtomValue(untrustedReceiptsAtom);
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
    (text: string) => {
      const info = getCashuTokenMessageInfo(
        text,
        takenProofs,
        allowTestMints,
        sentClaims,
        receivedProofs,
      );
      const review =
        info && byToken.size
          ? byToken.get(tokenProofsKey(info.tokenRaw) ?? "")
          : undefined;
      return info && review ? { ...info, review } : info;
    },
    [allowTestMints, takenProofs, sentClaims, receivedProofs, byToken],
  );
};
