import { useAtom, useAtomValue as useV } from "@linky-fit/linkstr-react";
import { Effect } from "effect";
import { useCallback, useEffect, useMemo } from "react";
import type { Translate } from "../../i18n/index";
import { runWrite } from "../../lib/storeWrite";
import * as O from "../../state/contacts/onboarding";
import * as G from "../../state/shell/guide";
import type { ContactsGuideKey } from "../../types/appTypes";
import { useExclusiveRun } from "../helpers";
import { useSettingsRepository } from "../useLinksync";

export interface OnboardingBeacon {
  readonly enabled: boolean;
  readonly supported: boolean;
}
interface Flags {
  cashuBalance: number;
  contactsCount: number;
  contactsOnboardingHasBackedUpKeys: boolean;
  contactsOnboardingHasPaid: boolean;
  contactsOnboardingHasSentMessage: boolean;
  t: Translate;
}
type Extras = ReturnType<typeof useContactsOnboardingExtras>;
type Row = readonly [ContactsGuideKey, Parameters<Translate>[0], boolean];
export const useContactsOnboardingExtras = (b: OnboardingBeacon) => {
  const [e, s] = [b.enabled, b.supported];
  const g = useV(O.hasContactGroupsAtom);
  const n = useV(O.hasLinkyNameAtom);
  const l = useV(O.hasListingsAtom);
  const p = useV(O.hasProxyPaymentSetupAtom);
  const u = useV(O.contactsOnboardingHasSupportedAtom);
  return useMemo(
    () => ({
      beaconEnabled: e,
      beaconSupported: s,
      hasContactGroups: g,
      hasLinkyName: n,
      hasListings: l,
      hasProxyPaymentSetup: p,
      hasSupportedLinky: u,
    }),
    [e, s, g, n, l, p, u],
  );
};
export const contactsOnboardingTasksOf = (i: Extras & Flags) => {
  const m = i.contactsOnboardingHasSentMessage;
  const k = i.contactsOnboardingHasBackedUpKeys;
  const rows: Row[] = [
    ["add_contact", "contactsOnboardingTaskAddContact", i.contactsCount > 0],
    ["message", "contactsOnboardingTaskMessage", m],
    ["topup", "contactsOnboardingTaskTopup", i.cashuBalance > 0],
    ["backup_keys", "contactsOnboardingTaskBackupKeys", k],
    ["pay", "contactsOnboardingTaskPay", i.contactsOnboardingHasPaid],
    ["linky_name", "contactsOnboardingTaskLinkyName", i.hasLinkyName],
    ["groups", "contactsOnboardingTaskGroups", i.hasContactGroups],
    [
      "proxy_payment",
      "contactsOnboardingTaskProxyPayment",
      i.hasProxyPaymentSetup,
    ],
    ["listings", "contactsOnboardingTaskListings", i.hasListings],
    ["support", "contactsOnboardingTaskSupport", i.hasSupportedLinky],
  ];
  if (i.beaconSupported)
    rows.splice(9, 0, [
      "beacon",
      "contactsOnboardingTaskBeacon",
      i.beaconEnabled,
    ]);
  const tasks = rows.map(([key, id, done]) => ({ key, label: i.t(id), done }));
  const [done, total] = [tasks.filter((x) => x.done).length, tasks.length];
  const percent = total ? Math.round((done / total) * 100) : 0;
  return { tasks, done, total, percent };
};
export const usePersistContactsOnboardingDismissed = () => {
  const [r, run] = [useSettingsRepository(), useExclusiveRun()];
  return useCallback(() => {
    const [k, d] = ["onboardingTutorial", "dismissed"] as const;
    const ef = Effect.flatMap(r.get(k), (v) =>
      v === d ? Effect.void : r.set(k, d),
    );
    void run(() => runWrite(ef).then(() => {}));
  }, [r, run]);
};
export const useContactsOnboardingProgress = (
  p: Flags & {
    beacon: OnboardingBeacon;
    contactsOnboardingDismissedSynced: boolean;
    persistContactsOnboardingDismissed: () => void;
    routeKind: string;
    stopContactsGuide: () => void;
  },
): void => {
  const [off, setOff] = useAtom(G.contactsOnboardingDismissedAtom);
  const [cel, setCel] = useAtom(G.contactsOnboardingCelebratingAtom);
  const ex = useContactsOnboardingExtras(p.beacon);
  const tasks = contactsOnboardingTasksOf({ ...ex, ...p });
  const show = !off && p.routeKind === "contacts";
  const synced = p.contactsOnboardingDismissedSynced;
  const persist = p.persistContactsOnboardingDismissed;
  const stop = p.stopContactsGuide;
  useEffect(
    () => (synced ? (setOff(true), stop()) : undefined),
    [synced, stop, setOff],
  );
  useEffect(() => (off ? persist() : undefined), [off, persist]);
  const allDone = tasks.total > 0 && tasks.done === tasks.total;
  useEffect(() => {
    if (off || !show || cel || !allDone) return;
    setCel(true);
    stop();
    const id = setTimeout(
      () => (setOff(true), persist(), stop(), setCel(false)),
      1400,
    );
    return () => clearTimeout(id);
  }, [allDone, cel, off, persist, setCel, setOff, show, stop]);
};
