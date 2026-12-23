import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import { Effect } from "effect";
import React from "react";
import { isFeatureEnabled } from "../../platform/features";
import type { Translate } from "../../i18n/index";
import { runWrite } from "../../lib/storeWrite";
import { useOwnProxyPaymentCurrencies } from "../profile/useProxyPaymentCurrencies";
import { useSettingsRepository } from "../useLinksync";
import {
  contactsOnboardingHasSupportedAtom,
  hasContactGroupsAtom,
  hasLinkyNameAtom,
  hasListingsAtom,
  hasProxyPaymentHistoryAtom,
} from "../../state/contacts/onboarding";
import {
  contactsOnboardingCelebratingAtom,
  contactsOnboardingDismissedAtom,
} from "../../state/shell/guide";
import type { ContactsGuideKey } from "../../types/appTypes";

/** The beacon as the onboarding reads it; an app without one passes both false. */
export interface OnboardingBeacon {
  readonly enabled: boolean;
  /** A beacon can run here (native shell). */
  readonly supported: boolean;
}

interface UseContactsOnboardingProgressParams {
  beacon: OnboardingBeacon;
  cashuBalance: number;
  contactsCount: number;
  contactsOnboardingDismissedSynced: boolean;
  contactsOnboardingHasBackedUpKeys: boolean;
  contactsOnboardingHasPaid: boolean;
  contactsOnboardingHasSentMessage: boolean;
  persistContactsOnboardingDismissed: () => void;
  routeKind: string;
  stopContactsGuide: () => void;
  t: Translate;
}

export interface ContactsOnboardingTask {
  done: boolean;
  key: ContactsGuideKey;
  label: string;
}

export interface ContactsOnboardingTasksSummary {
  done: number;
  percent: number;
  tasks: readonly ContactsOnboardingTask[];
  total: number;
}

/** The onboarding tasks that are not a tutorial step of their own: read from atoms and the beacon. */
export interface ContactsOnboardingExtras {
  beaconEnabled: boolean;
  /** The beacon task is listed only where a beacon can run (native shell). */
  beaconSupported: boolean;
  hasContactGroups: boolean;
  /** The user owns a name@linky.fit lightning address. */
  hasLinkyName: boolean;
  /** The user has a listing of their own. */
  hasListings: boolean;
  hasProxyPaymentSetup: boolean;
  /** The user supported Linky from this device, once or regularly. */
  hasSupportedLinky: boolean;
}

interface ContactsOnboardingProgressInput extends ContactsOnboardingExtras {
  cashuBalance: number;
  contactsCount: number;
  contactsOnboardingHasBackedUpKeys: boolean;
  contactsOnboardingHasPaid: boolean;
  contactsOnboardingHasSentMessage: boolean;
  t: Translate;
}

export const useContactsOnboardingExtras = ({
  enabled: beaconEnabled,
  supported: beaconSupported,
}: OnboardingBeacon): ContactsOnboardingExtras => {
  const hasContactGroups = useAtomValue(hasContactGroupsAtom);
  const hasLinkyName = useAtomValue(hasLinkyNameAtom);
  const hasListings = useAtomValue(hasListingsAtom);
  const hasHistory = useAtomValue(hasProxyPaymentHistoryAtom);
  const hasProxyPaymentSetup =
    useOwnProxyPaymentCurrencies().length > 0 || hasHistory;
  const hasSupportedLinky = useAtomValue(contactsOnboardingHasSupportedAtom);
  return React.useMemo(
    () => ({
      beaconEnabled,
      beaconSupported,
      hasContactGroups,
      hasLinkyName,
      hasListings,
      hasProxyPaymentSetup,
      hasSupportedLinky,
    }),
    [
      beaconEnabled,
      beaconSupported,
      hasContactGroups,
      hasLinkyName,
      hasListings,
      hasProxyPaymentSetup,
      hasSupportedLinky,
    ],
  );
};

export const contactsOnboardingTasksOf = ({
  beaconEnabled,
  beaconSupported,
  cashuBalance,
  contactsCount,
  contactsOnboardingHasBackedUpKeys,
  contactsOnboardingHasPaid,
  contactsOnboardingHasSentMessage,
  hasContactGroups,
  hasLinkyName,
  hasListings,
  hasProxyPaymentSetup,
  hasSupportedLinky,
  t,
}: ContactsOnboardingProgressInput): ContactsOnboardingTasksSummary => {
  const tasks: ContactsOnboardingTask[] = [
    {
      key: "add_contact",
      label: t("contactsOnboardingTaskAddContact"),
      done: contactsCount > 0,
    },
    {
      key: "message",
      label: t("contactsOnboardingTaskMessage"),
      done: contactsOnboardingHasSentMessage,
    },
    {
      key: "topup",
      label: t("contactsOnboardingTaskTopup"),
      done: cashuBalance > 0,
    },
    {
      key: "backup_keys",
      label: t("contactsOnboardingTaskBackupKeys"),
      done: contactsOnboardingHasBackedUpKeys,
    },
    {
      key: "pay",
      label: t("contactsOnboardingTaskPay"),
      done: contactsOnboardingHasPaid,
    },
    ...(isFeatureEnabled("purchaseLightningAddress")
      ? [
          {
            key: "linky_name" as const,
            label: t("contactsOnboardingTaskLinkyName"),
            done: hasLinkyName,
          },
        ]
      : []),
    {
      key: "groups",
      label: t("contactsOnboardingTaskGroups"),
      done: hasContactGroups,
    },
    ...(isFeatureEnabled("proxyPayments")
      ? [
          {
            key: "proxy_payment" as const,
            label: t("contactsOnboardingTaskProxyPayment"),
            done: hasProxyPaymentSetup,
          },
        ]
      : []),
    {
      key: "listings",
      label: t("contactsOnboardingTaskListings"),
      done: hasListings,
    },
    ...(beaconSupported
      ? [
          {
            key: "beacon" as const,
            label: t("contactsOnboardingTaskBeacon"),
            done: beaconEnabled,
          },
        ]
      : []),
    ...(isFeatureEnabled("recurringSupportLinky")
      ? [
          {
            key: "support" as const,
            label: t("contactsOnboardingTaskSupport"),
            done: hasSupportedLinky,
          },
        ]
      : []),
  ];

  const done = tasks.reduce((sum, task) => sum + (task.done ? 1 : 0), 0);
  const total = tasks.length;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  return { tasks, done, total, percent };
};

/** Mirrors a dismissal into the synced setting, so the user's other devices hide the checklist too. */
export const usePersistContactsOnboardingDismissed = () => {
  const settingsRepository = useSettingsRepository();
  const inFlightRef = React.useRef(false);
  return React.useCallback(() => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    void runWrite(
      Effect.flatMap(settingsRepository.get("onboardingTutorial"), (stored) =>
        stored === "dismissed"
          ? Effect.void
          : settingsRepository.set("onboardingTutorial", "dismissed"),
      ),
    ).finally(() => {
      inFlightRef.current = false;
    });
  }, [settingsRepository]);
};

/**
 * Takes over a dismissal synced from another device, mirrors a local one
 * into the synced setting and closes the checklist once every task is done.
 * Mounted once by the shell.
 */
export const useContactsOnboardingProgress = ({
  beacon,
  cashuBalance,
  contactsCount,
  contactsOnboardingDismissedSynced,
  contactsOnboardingHasBackedUpKeys,
  contactsOnboardingHasPaid,
  contactsOnboardingHasSentMessage,
  persistContactsOnboardingDismissed,
  routeKind,
  stopContactsGuide,
  t,
}: UseContactsOnboardingProgressParams) => {
  const [contactsOnboardingDismissed, setContactsOnboardingDismissed] = useAtom(
    contactsOnboardingDismissedAtom,
  );
  const [contactsOnboardingCelebrating, setContactsOnboardingCelebrating] =
    useAtom(contactsOnboardingCelebratingAtom);
  const {
    beaconEnabled,
    beaconSupported,
    hasContactGroups,
    hasLinkyName,
    hasListings,
    hasProxyPaymentSetup,
    hasSupportedLinky,
  } = useContactsOnboardingExtras(beacon);

  const contactsOnboardingTasks = React.useMemo(
    () =>
      contactsOnboardingTasksOf({
        beaconEnabled,
        beaconSupported,
        cashuBalance,
        contactsCount,
        contactsOnboardingHasBackedUpKeys,
        contactsOnboardingHasPaid,
        contactsOnboardingHasSentMessage,
        hasContactGroups,
        hasLinkyName,
        hasListings,
        hasProxyPaymentSetup,
        hasSupportedLinky,
        t,
      }),
    [
      beaconEnabled,
      beaconSupported,
      cashuBalance,
      contactsCount,
      contactsOnboardingHasBackedUpKeys,
      contactsOnboardingHasPaid,
      contactsOnboardingHasSentMessage,
      hasContactGroups,
      hasLinkyName,
      hasListings,
      hasProxyPaymentSetup,
      hasSupportedLinky,
      t,
    ],
  );

  const showContactsOnboarding =
    !contactsOnboardingDismissed && routeKind === "contacts";

  React.useEffect(() => {
    if (!contactsOnboardingDismissedSynced) return;
    setContactsOnboardingDismissed(true);
    stopContactsGuide();
  }, [
    contactsOnboardingDismissedSynced,
    stopContactsGuide,
    setContactsOnboardingDismissed,
  ]);

  React.useEffect(() => {
    if (!contactsOnboardingDismissed) return;
    persistContactsOnboardingDismissed();
  }, [contactsOnboardingDismissed, persistContactsOnboardingDismissed]);

  const dismissContactsOnboarding = React.useCallback(() => {
    setContactsOnboardingDismissed(true);
    persistContactsOnboardingDismissed();
    stopContactsGuide();
  }, [
    persistContactsOnboardingDismissed,
    stopContactsGuide,
    setContactsOnboardingDismissed,
  ]);

  React.useEffect(() => {
    if (contactsOnboardingDismissed) return;
    if (!showContactsOnboarding) return;
    if (contactsOnboardingCelebrating) return;

    const total = contactsOnboardingTasks.total;
    if (!total) return;
    if (contactsOnboardingTasks.done !== total) return;

    setContactsOnboardingCelebrating(true);
    stopContactsGuide();
    const timeoutId = setTimeout(() => {
      dismissContactsOnboarding();
      setContactsOnboardingCelebrating(false);
    }, 1400);

    return () => {
      clearTimeout(timeoutId);
    };
  }, [
    contactsOnboardingCelebrating,
    contactsOnboardingDismissed,
    contactsOnboardingTasks.done,
    contactsOnboardingTasks.total,
    dismissContactsOnboarding,
    showContactsOnboarding,
    stopContactsGuide,
    setContactsOnboardingCelebrating,
  ]);

  return {
    contactsOnboardingCelebrating,
    contactsOnboardingTasks,
    dismissContactsOnboarding,
    showContactsOnboarding,
  };
};
