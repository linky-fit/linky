import { useAtomValue } from "@linky-fit/linkstr-react";
import type { AutoswapEstimate, WalletBalances } from "@linky-fit/linkshu";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import React from "react";
import { formatMintHost } from "../../utils/mint";
import {
  moveFundsCommandsAtom,
  type ConfirmedMintMove,
  type EstimateMintMoveOutcome,
  type MintMove,
  type MoveConfirmedMintFundsOutcome,
} from "../../state/wallet/moveFunds";
import { useDisplayAmounts, useSetStatus, useTranslation } from "../shell";

export type { ConfirmedMintMove, MintMove } from "../../state/wallet/moveFunds";

/** How a confirmed move ended: funds left the source, the user has to confirm again over `balances`, or nothing moved. */
export type ConfirmedMoveResult =
  | { readonly _tag: "Moved" }
  | { readonly _tag: "Changed"; readonly balances: WalletBalances }
  | { readonly _tag: "NotMoved" };

/**
 * Moving funds between mints (linkshu Autoswap), with its status lines.
 * `exactEstimates` prices by linkshu's exact rules, which a move confirmed
 * through `moveConfirmedMintFunds` is held to.
 */
export const useMoveMintFunds = ({
  exactEstimates = false,
}: { readonly exactEstimates?: boolean } = {}) => {
  const { formatDisplayedAmountParts } = useDisplayAmounts();
  const setStatus = useSetStatus();
  const { t } = useTranslation();
  const commands = Option.getOrNull(
    AsyncResult.value(useAtomValue(moveFundsCommandsAtom)),
  );
  const formatAmount = React.useCallback(
    (amountSat: number): string => {
      const parts = formatDisplayedAmountParts(amountSat);
      return `${parts.approxPrefix}${parts.amountText} ${parts.unitLabel}`;
    },
    [formatDisplayedAmountParts],
  );

  /** Prices a move without reporting the outcome. */
  const priceMintMove = React.useCallback(
    async (move: MintMove): Promise<EstimateMintMoveOutcome> =>
      commands === null
        ? { _tag: "Unavailable" }
        : commands.estimateMintMove(move, { exact: exactEstimates }),
    [commands, exactEstimates],
  );

  const estimateMintMove = React.useCallback(
    async (move: MintMove): Promise<AutoswapEstimate | null> => {
      const outcome = await priceMintMove(move);
      switch (outcome._tag) {
        case "Estimated":
          return outcome.estimate;
        case "Unavailable":
          setStatus(t("mintMoveUnavailable"));
          return null;
        case "Insufficient":
        case "Failed":
          setStatus(`${t("mintMoveEstimateFailed")}: ${outcome.detail}`);
          return null;
      }
    },
    [priceMintMove, setStatus, t],
  );

  /** Shows a move's outcome; true once the funds left the source (arrived, or claim pending). */
  const reportMove = React.useCallback(
    (
      move: MintMove,
      outcome: Exclude<MoveConfirmedMintFundsOutcome, { _tag: "Changed" }>,
    ): boolean => {
      switch (outcome._tag) {
        case "Moved":
          setStatus(
            t("mintMoveDone")
              .replace("{amount}", formatAmount(outcome.receipt.movedAmount))
              .replace("{mint}", formatMintHost(move.targetMint))
              .replace("{fee}", formatAmount(outcome.receipt.feePaid)),
          );
          return true;
        case "ClaimPending":
          setStatus(t("mintMovePending"));
          return true;
        case "Unavailable":
          setStatus(t("mintMoveUnavailable"));
          return false;
        case "Busy":
          setStatus(t("walletBusy"));
          return false;
        case "Failed":
          setStatus(`${t("mintMoveFailed")}: ${outcome.detail}`);
          return false;
      }
    },
    [formatAmount, setStatus, t],
  );

  /** Resolves true once the funds left the source (arrived, or claim pending). */
  const moveMintFunds = React.useCallback(
    async (move: MintMove): Promise<boolean> => {
      if (commands === null) {
        setStatus(t("mintMoveUnavailable"));
        return false;
      }
      const outcome = await commands.moveMintFunds(move, {
        onStarted: () => setStatus(t("mintMoveProcessing")),
      });
      return reportMove(move, outcome);
    },
    [commands, reportMove, setStatus, t],
  );

  /** Moves exactly what the user confirmed, or nothing when balances or the default mint changed since. */
  const moveConfirmedMintFunds = React.useCallback(
    async (move: ConfirmedMintMove): Promise<ConfirmedMoveResult> => {
      if (commands === null) {
        setStatus(t("mintMoveUnavailable"));
        return { _tag: "NotMoved" };
      }
      const outcome = await commands.moveConfirmedMintFunds(move, {
        onStarted: () => setStatus(t("mintMoveProcessing")),
      });
      if (outcome._tag === "Changed") {
        setStatus(t("mintMoveChanged"));
        return outcome;
      }
      return { _tag: reportMove(move, outcome) ? "Moved" : "NotMoved" };
    },
    [commands, reportMove, setStatus, t],
  );

  /** "Move to default mint": sweeps the largest other mint, once the user confirmed. */
  const meltToDefaultMint = React.useCallback(async (): Promise<void> => {
    if (commands === null) {
      setStatus(t("cashuMeltToMainMintUnavailable"));
      return;
    }
    const outcome = await commands.meltToDefaultMint({
      onStarted: () => setStatus(t("cashuMeltToMainMintProcessing")),
    });
    const format = (amountSat: number) => {
      const parts = formatDisplayedAmountParts(amountSat);
      return (template: string) =>
        template
          .replace("{amount}", `${parts.approxPrefix}${parts.amountText}`)
          .replace("{unit}", parts.unitLabel);
    };
    switch (outcome._tag) {
      case "Moved":
        setStatus(
          format(outcome.movedAmount)(t("cashuMeltToMainMintDone")).replace(
            "{mint}",
            formatMintHost(outcome.targetMint),
          ),
        );
        return;
      case "ClaimPending":
        setStatus(format(outcome.amount)(t("cashuMeltToMainMintPending")));
        return;
      case "InvalidTarget":
        setStatus(t("mintUrlInvalid"));
        return;
      case "Unavailable":
        setStatus(t("cashuMeltToMainMintUnavailable"));
        return;
      case "Busy":
        setStatus(t("walletBusy"));
        return;
      case "Failed":
        setStatus(`${t("cashuMeltToMainMintFailed")}: ${outcome.detail}`);
        return;
    }
  }, [commands, formatDisplayedAmountParts, setStatus, t]);

  return {
    estimateMintMove,
    meltToDefaultMint,
    moveConfirmedMintFunds,
    moveMintFunds,
    priceMintMove,
  };
};
