import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import {
  mintMoveCovers,
  type AutoswapEstimate,
  type MintMovePlan,
  type MintUrl,
  type WalletBalances,
} from "@linky-fit/linkshu";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useWalletInventory } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import {
  useMoveMintFunds,
  type ConfirmedMintMove,
} from "@linky-fit/linky-core/react/wallet/useMoveMintFunds";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { defaultMintAtom } from "@linky-fit/linky-core/state/wallet/defaultMint";
import { planDefaultMintMove } from "@linky-fit/linky-core/state/wallet/moveFunds";
import { Atom } from "effect/reactivity";
import { useCallback } from "react";

/** The move into the default mint the user is asked to confirm, as it was shown. */
export interface MintMoveOffer {
  readonly move: ConfirmedMintMove;
  /** The payment the move is for; absent for a move asked for on its own. */
  readonly paymentSat?: number;
}

export const mintMoveOfferAtom = Atom.keepAlive(
  Atom.make<MintMoveOffer | null>(null),
);

const moveOf = (plan: MintMovePlan): ConfirmedMintMove => ({
  sourceMint: plan.fromMint,
  targetMint: plan.toMint,
  sourceBalance: plan.sourceBalance,
  maxFromSource: plan.sourceBalance,
  targetBalance: plan.targetBalance,
});

/** What follows a move that changed: another offer over `balances`, or why none applies. */
export type MintMoveReplan =
  | { readonly _tag: "Offer"; readonly offer: MintMoveOffer }
  /** One mint now pays the payment. */
  | { readonly _tag: "Covered" }
  /** No move makes one mint pay the payment. */
  | { readonly _tag: "Insufficient" }
  /** No other mint holds funds to move. */
  | { readonly _tag: "Unavailable" };

export const replanMintMoveOffer = ({
  balances,
  defaultMint,
  mainMintUrl,
  paymentSat,
}: {
  readonly balances: WalletBalances;
  readonly defaultMint: string | null;
  readonly mainMintUrl: string;
  readonly paymentSat: number | undefined;
}): MintMoveReplan => {
  const plan = planDefaultMintMove(balances.perMint, defaultMint, mainMintUrl);
  if (paymentSat === undefined)
    return plan === null
      ? { _tag: "Unavailable" }
      : { _tag: "Offer", offer: { move: moveOf(plan) } };
  if (paymentSat <= balances.spendable) return { _tag: "Covered" };
  return plan !== null &&
    mintMoveCovers({ plan, amount: paymentSat, spendable: balances.spendable })
    ? { _tag: "Offer", offer: { move: moveOf(plan), paymentSat } }
    : { _tag: "Insufficient" };
};

/** Whether the move, priced to deliver `estimate.amount`, still makes one mint pay the offer's payment. */
export const pricedOfferCovers = (
  offer: MintMoveOffer,
  estimate: AutoswapEstimate,
): boolean =>
  offer.paymentSat === undefined ||
  (offer.move.targetBalance ?? 0) + estimate.amount >= offer.paymentSat;

/**
 * Offers the move into the default mint over the balances on screen: the
 * largest other mint, all of it. `payment` names the pair a payment's
 * shortfall planned and its amount; balances that plan another pair report
 * `payInsufficient`.
 */
export const useMintMoveOffer = () => {
  const { config } = useAtomValue(platformAtom);
  const defaultMint = useAtomValue(defaultMintAtom);
  const { balances } = useWalletInventory();
  const setOffer = useAtomSet(mintMoveOfferAtom);
  const setStatus = useSetStatus();
  const { t } = useTranslation();
  return useCallback(
    (payment?: {
      readonly fromMint: MintUrl;
      readonly toMint: MintUrl;
      readonly amountSat: number;
    }) => {
      const plan = planDefaultMintMove(
        balances.perMint,
        defaultMint,
        config.mainMintUrl,
      );
      if (plan === null) {
        setStatus(t("cashuMeltToMainMintUnavailable"));
        return;
      }
      if (
        payment !== undefined &&
        (payment.fromMint !== plan.fromMint || payment.toMint !== plan.toMint)
      ) {
        setStatus(t("payInsufficient"));
        return;
      }
      setOffer({
        move: moveOf(plan),
        ...(payment === undefined ? {} : { paymentSat: payment.amountSat }),
      });
    },
    [balances.perMint, config.mainMintUrl, defaultMint, setOffer, setStatus, t],
  );
};

/**
 * After a move changed: prices the move `balances` now call for and offers
 * it while its arrival still covers the payment, or closes and says why
 * there is none. Pricing first keeps a move the fees refuse from being
 * offered again unchanged.
 */
export const useReplanMintMoveOffer = () => {
  const { config } = useAtomValue(platformAtom);
  const defaultMint = useAtomValue(defaultMintAtom);
  const setOffer = useAtomSet(mintMoveOfferAtom);
  const setStatus = useSetStatus();
  const { priceMintMove } = useMoveMintFunds({ exactEstimates: true });
  const { t } = useTranslation();
  return useCallback(
    async (balances: WalletBalances, paymentSat: number | undefined) => {
      const replan = replanMintMoveOffer({
        balances,
        defaultMint,
        mainMintUrl: config.mainMintUrl,
        paymentSat,
      });
      switch (replan._tag) {
        case "Offer": {
          const { offer } = replan;
          const priced = await priceMintMove({
            sourceMint: offer.move.sourceMint,
            targetMint: offer.move.targetMint,
          });
          if (
            priced._tag === "Estimated" &&
            pricedOfferCovers(offer, priced.estimate)
          ) {
            setOffer(offer);
            return;
          }
          setOffer(null);
          setStatus(
            priced._tag === "Failed"
              ? `${t("mintMoveEstimateFailed")}: ${priced.detail}`
              : priced._tag === "Unavailable"
                ? t("mintMoveUnavailable")
                : t("payInsufficient"),
          );
          return;
        }
        case "Covered":
          setOffer(null);
          setStatus(t("mintMoveNoLongerNeeded"));
          return;
        case "Insufficient":
          setOffer(null);
          setStatus(t("payInsufficient"));
          return;
        case "Unavailable":
          setOffer(null);
          setStatus(t("cashuMeltToMainMintUnavailable"));
          return;
      }
    },
    [config.mainMintUrl, defaultMint, priceMintMove, setOffer, setStatus, t],
  );
};
