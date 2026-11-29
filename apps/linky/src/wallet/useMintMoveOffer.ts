import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import type { MintUrl } from "@linky-fit/linkshu";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useWalletInventory } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import type { ConfirmedMintMove } from "@linky-fit/linky-core/react/wallet/useMoveMintFunds";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { defaultMintAtom } from "@linky-fit/linky-core/state/wallet/defaultMint";
import { planDefaultMintMove } from "@linky-fit/linky-core/state/wallet/moveFunds";
import { Atom } from "effect/reactivity";
import { useCallback } from "react";

/** The move into the default mint the user is asked to confirm, as it was shown. */
export const mintMoveOfferAtom = Atom.keepAlive(
  Atom.make<ConfirmedMintMove | null>(null),
);

/**
 * Offers the move into the default mint over the balances on screen: the
 * largest other mint, all of it. `expected` is the pair a payment's
 * shortfall named; balances that plan another pair report `payInsufficient`.
 */
export const useMintMoveOffer = () => {
  const { config } = useAtomValue(platformAtom);
  const defaultMint = useAtomValue(defaultMintAtom);
  const { balances } = useWalletInventory();
  const setOffer = useAtomSet(mintMoveOfferAtom);
  const setStatus = useSetStatus();
  const { t } = useTranslation();
  return useCallback(
    (expected?: { readonly fromMint: MintUrl; readonly toMint: MintUrl }) => {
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
        expected !== undefined &&
        (expected.fromMint !== plan.fromMint || expected.toMint !== plan.toMint)
      ) {
        setStatus(t("payInsufficient"));
        return;
      }
      setOffer({
        sourceMint: plan.fromMint,
        targetMint: plan.toMint,
        sourceBalance: plan.sourceBalance,
        maxFromSource: plan.sourceBalance,
        targetBalance: plan.targetBalance,
      });
    },
    [balances.perMint, config.mainMintUrl, defaultMint, setOffer, setStatus, t],
  );
};
