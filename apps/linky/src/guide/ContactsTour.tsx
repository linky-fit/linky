import { useAtomValue } from "@linky-fit/linkstr-react";
import { contactsGuideDoneByTask } from "@linky-fit/linky-core/lib/contactsGuideFollow";
import { useContactsGuideOverlay } from "@linky-fit/linky-core/react/guide/useContactsGuideControls";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  contactsOnboardingHasSupportedAtom,
  hasLinkyNameAtom,
  hasListingsAtom,
} from "@linky-fit/linky-core/state/contacts/onboarding";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { isDeletedContact } from "@linky-fit/linky-core/utils/contactName";
import { GuidedTour, useTourTargetRect } from "@linky-fit/ui";
import { useMemo } from "react";
import { useOnboardingFlags, useOnboardingProgress } from "./onboarding";
import { useContactsTour } from "./useContactsTour";

/** The tour's step card over the app, highlighting the step's target wherever it is on screen. */
export function TourOverlay() {
  const { t } = useTranslation();
  const { activeStep, back, next, stop } = useContactsGuideOverlay();
  const step = activeStep?.step ?? null;
  const target = useTourTargetRect(step?.target ?? null);
  if (!activeStep || !step) return null;
  const number = activeStep.idx + 1;
  return (
    <GuidedTour
      adaptive
      title={t(step.titleKey)}
      description={t(step.bodyKey)}
      step={number}
      total={activeStep.total}
      target={target}
      back={{ label: t("guideBack"), onPress: back }}
      next={{
        label: number >= activeStep.total ? t("guideDone") : t("guideNext"),
        onPress: next,
      }}
      skip={{ label: t("guideSkip"), onPress: stop }}
    />
  );
}

/** The onboarding checklist's upkeep, the tour's moves across screens and its card. Mounted once by the shell. */
export function ContactsTour() {
  useOnboardingProgress();
  const flags = useOnboardingFlags();
  const hasLinkyName = useAtomValue(hasLinkyNameAtom);
  const hasListings = useAtomValue(hasListingsAtom);
  const hasSupported = useAtomValue(contactsOnboardingHasSupportedAtom);
  const doneByTask = useMemo(
    () =>
      contactsGuideDoneByTask({
        cashuBalance: flags.cashuBalance,
        hasBackedUpKeys: flags.contactsOnboardingHasBackedUpKeys,
        hasLinkyName,
        hasListings,
        hasPaid: flags.contactsOnboardingHasPaid,
        hasSentMessage: flags.contactsOnboardingHasSentMessage,
        hasSupported,
      }),
    [
      flags.cashuBalance,
      flags.contactsOnboardingHasBackedUpKeys,
      flags.contactsOnboardingHasPaid,
      flags.contactsOnboardingHasSentMessage,
      hasLinkyName,
      hasListings,
      hasSupported,
    ],
  );
  const contacts = useAtomValue(contactsAtom);
  const savedContacts = useMemo(
    () => contacts.filter((contact) => !isDeletedContact(contact)),
    [contacts],
  );
  useContactsTour({ contacts: savedContacts, doneByTask });
  return <TourOverlay />;
}
