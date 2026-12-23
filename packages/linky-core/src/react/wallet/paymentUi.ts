import { isFeatureEnabled } from "../../platform/features";
import {
  RegistryContext,
  useAtom,
  useAtomSet,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import React from "react";
import type { Translate } from "../../i18n/index";
import type { DisplayAmountParts } from "../../utils/displayAmounts";
import {
  contactsOnboardingHasPaidAtom,
  contactsOnboardingHasSupportedAtom,
} from "../../state/contacts/onboarding";
import { isLinkyContact } from "../../lib/feedbackContact";
import { pendingPaymentMintMoveAtom } from "../../state/shell/confirmations";
import { walletOpRunningAtom } from "../../state/wallet/opQueue";
import type { FundsCheck } from "../../state/wallet/payments";
import { paymentsCommandsAtom } from "../../state/wallet/payments";

/** A paid/queued copy template with its `{amount}`, `{unit}` and `{name}` filled in. */
export const paymentCopy = (
  template: string,
  amount: DisplayAmountParts,
  name = "",
): string =>
  template
    .replace("{amount}", `${amount.approxPrefix}${amount.amountText}`)
    .replace("{unit}", amount.unitLabel)
    .replace("{name}", name);

/** The payment commands, null until the linkshu runtime is up. */
export const usePaymentsCommands = () =>
  Option.getOrNull(AsyncResult.value(useAtomValue(paymentsCommandsAtom)));

/** Whether another wallet operation keeps a payment from starting; if so, says so and leaves the retry to the user. */
export const useRefuseWhileBusy = (
  setStatus: (status: string) => void,
  t: Translate,
) => {
  // Read when a payment starts, so a render that is behind neither lets one through nor refuses one.
  const registry = React.useContext(RegistryContext);
  return React.useCallback((): boolean => {
    if (!registry.get(walletOpRunningAtom)) return false;
    setStatus(t("walletBusy"));
    return true;
  }, [registry, setStatus, t]);
};

/** Remembers that the user paid once, which ends the contacts onboarding. */
export const useRememberFirstPayment = () => {
  const setHasPaid = useAtomSet(contactsOnboardingHasPaidAtom);
  return React.useCallback(() => setHasPaid(true), [setHasPaid]);
};

/** Remembers a payment to the Linky team, which ticks off the support task of the contacts onboarding. */
export const useRememberLinkySupport = () => {
  // Read through the registry only on a payment to the team, so the flag is
  // not seeded for every payment hook.
  const registry = React.useContext(RegistryContext);
  return React.useCallback(
    (contact: { readonly npub?: string | null | undefined } | null) => {
      if (
        contact &&
        isFeatureEnabled("supportLinky") &&
        isLinkyContact(contact)
      )
        registry.set(contactsOnboardingHasSupportedAtom, true);
    },
    [registry],
  );
};

export type Shortfall = Exclude<FundsCheck, { readonly _tag: "Covered" }>;

interface UsePaymentMintMoveParams {
  meltToDefaultMint: () => Promise<void>;
  setStatus: React.Dispatch<React.SetStateAction<string | null>>;
  t: Translate;
  walletOpRunning: boolean;
}

/**
 * A payment no single mint covers: either the move into the default mint
 * the user confirms first, or the insufficient-funds status.
 */
export const usePaymentMintMove = ({
  meltToDefaultMint,
  setStatus,
  t,
  walletOpRunning,
}: UsePaymentMintMoveParams) => {
  const [
    pendingPaymentMintMeltConfirmation,
    setPendingPaymentMintMeltConfirmation,
  ] = useAtom(pendingPaymentMintMoveAtom);

  const reportShortfall = React.useCallback(
    (shortfall: Shortfall) => {
      if (shortfall._tag === "Insufficient") {
        setStatus(t("payInsufficient"));
        return;
      }
      setPendingPaymentMintMeltConfirmation({
        fromMint: shortfall.fromMint,
        toMint: shortfall.toMint,
      });
    },
    [setStatus, t, setPendingPaymentMintMeltConfirmation],
  );

  const closePaymentMintMeltConfirmation = React.useCallback(() => {
    if (walletOpRunning) return;
    setPendingPaymentMintMeltConfirmation(null);
  }, [walletOpRunning, setPendingPaymentMintMeltConfirmation]);

  const confirmPaymentMintMelt = React.useCallback(async () => {
    if (walletOpRunning) return;
    setPendingPaymentMintMeltConfirmation(null);
    await meltToDefaultMint();
  }, [
    meltToDefaultMint,
    walletOpRunning,
    setPendingPaymentMintMeltConfirmation,
  ]);

  return {
    closePaymentMintMeltConfirmation,
    confirmPaymentMintMelt,
    pendingPaymentMintMeltConfirmation,
    reportShortfall,
  };
};
