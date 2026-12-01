import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { useStopContactsGuide } from "@linky-fit/linky-core/react/guide/useContactsGuideControls";
import {
  contactsOnboardingTasksOf,
  useContactsOnboardingExtras,
  useContactsOnboardingProgress,
  usePersistContactsOnboardingDismissed,
  type OnboardingBeacon,
} from "@linky-fit/linky-core/react/guide/useContactsOnboardingProgress";
import { useSetting } from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useWalletBalance } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import {
  contactsOnboardingHasBackedUpKeysAtom,
  contactsOnboardingHasPaidAtom,
  contactsOnboardingHasSentMessageAtom,
} from "@linky-fit/linky-core/state/contacts/onboarding";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { contactsOnboardingDismissedAtom } from "@linky-fit/linky-core/state/shell/guide";
import { useCallback, useMemo } from "react";
import { useCurrentRoute } from "../navigation/navigate";

/** The beacon is not built here yet, so its task stays off the list, as in the Vite web app. */
export const NO_BEACON: OnboardingBeacon = { enabled: false, supported: false };

/** What the checklist reads besides its synced extras: the balance, the contacts and this device's flags. */
export const useOnboardingFlags = () => {
  const { config } = useAtomValue(platformAtom);
  return {
    cashuBalance: useWalletBalance(config.mainMintUrl).cashuBalance,
    contactsCount: useAtomValue(contactsAtom).length,
    contactsOnboardingHasBackedUpKeys: useAtomValue(
      contactsOnboardingHasBackedUpKeysAtom,
    ),
    contactsOnboardingHasPaid: useAtomValue(contactsOnboardingHasPaidAtom),
    contactsOnboardingHasSentMessage: useAtomValue(
      contactsOnboardingHasSentMessageAtom,
    ),
  };
};

/** The onboarding tasks, each with whether the user did it, and the progress. */
export const useOnboardingTasks = () => {
  const { t } = useTranslation();
  const {
    cashuBalance,
    contactsCount,
    contactsOnboardingHasBackedUpKeys,
    contactsOnboardingHasPaid,
    contactsOnboardingHasSentMessage,
  } = useOnboardingFlags();
  const extras = useContactsOnboardingExtras(NO_BEACON);
  return useMemo(
    () =>
      contactsOnboardingTasksOf({
        ...extras,
        cashuBalance,
        contactsCount,
        contactsOnboardingHasBackedUpKeys,
        contactsOnboardingHasPaid,
        contactsOnboardingHasSentMessage,
        t,
      }),
    [
      cashuBalance,
      contactsCount,
      contactsOnboardingHasBackedUpKeys,
      contactsOnboardingHasPaid,
      contactsOnboardingHasSentMessage,
      extras,
      t,
    ],
  );
};

/** Hides the checklist on this device and, through the synced setting, on the user's others; ends a running tour. */
export const useDismissChecklist = () => {
  const setDismissed = useAtomSet(contactsOnboardingDismissedAtom);
  const persistDismissed = usePersistContactsOnboardingDismissed();
  const stopGuide = useStopContactsGuide();
  return useCallback(() => {
    setDismissed(true);
    persistDismissed();
    stopGuide();
  }, [persistDismissed, setDismissed, stopGuide]);
};

/** Adopts a dismissal synced from another device, mirrors a local one, and closes a finished checklist. Mounted once by the shell. */
export const useOnboardingProgress = (): void => {
  const { t } = useTranslation();
  useContactsOnboardingProgress({
    ...useOnboardingFlags(),
    beacon: NO_BEACON,
    contactsOnboardingDismissedSynced:
      useSetting("onboardingTutorial") === "dismissed",
    persistContactsOnboardingDismissed: usePersistContactsOnboardingDismissed(),
    routeKind: useCurrentRoute()?.kind ?? "",
    stopContactsGuide: useStopContactsGuide(),
    t,
  });
};

/** The progress line, e.g. "Completed 2/10". */
export const useProgressText = () => {
  const { t } = useTranslation();
  return ({ done, total }: { done: number; total: number }) =>
    t("contactsOnboardingProgress")
      .replace(/\{done\}/g, String(done))
      .replace(/\{total\}/g, String(total));
};
