import * as M from "../../state/wallet/moveFunds";
import { formatMintHost } from "../../utils/mint";
import { useDisplayAmounts, useSetStatus, useTranslation } from "../shell";
import * as UI from "./paymentUi";

export type { ConfirmedMintMove, MintMove } from "../../state/wallet/moveFunds";

const UN = { _tag: "Unavailable" } as const;
export const useMoveMintFunds = (opt?: {
  readonly exactEstimates?: boolean;
}) => {
  const exact = opt?.exactEstimates ?? false;
  const cmd = UI.useAsyncAtom(M.moveFundsCommandsAtom);
  const { formatDisplayedAmountParts: parts } = useDisplayAmounts();
  const set = useSetStatus();
  const { t } = useTranslation();
  const priceMintMove = async (move: M.MintMove) =>
    cmd ? cmd.estimateMintMove(move, { exact }) : UN;
  return {
    priceMintMove,
    estimateMintMove: async (move: M.MintMove) => {
      const o = await priceMintMove(move);
      if (o._tag === "Estimated") return o.estimate;
      set(
        o._tag === "Unavailable"
          ? t("mintMoveUnavailable")
          : `${t("mintMoveEstimateFailed")}: ${o.detail}`,
      );
      return null;
    },
    moveConfirmedMintFunds: async (move: M.ConfirmedMintMove) => {
      const o = cmd
        ? await cmd.moveConfirmedMintFunds(move, {
            onStarted: () => set(t("mintMoveProcessing")),
          })
        : UN;
      if (o._tag === "Changed") {
        set(t("mintMoveChanged"));
        return o;
      }
      if (o._tag === "Moved")
        set(
          t("mintMoveDone")
            .replace("{amount}", UI.fmtAmt(parts, o.receipt.movedAmount))
            .replace("{mint}", formatMintHost(move.targetMint))
            .replace("{fee}", UI.fmtAmt(parts, o.receipt.feePaid)),
        );
      else if (o._tag === "ClaimPending") set(t("mintMovePending"));
      else if (o._tag === "Unavailable") set(t("mintMoveUnavailable"));
      else if (o._tag === "Failed") set(`${t("mintMoveFailed")}: ${o.detail}`);
      const moved = o._tag === "Moved" || o._tag === "ClaimPending";
      return { _tag: moved ? ("Moved" as const) : ("NotMoved" as const) };
    },
  };
};
