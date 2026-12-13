import * as Links from "@linky-fit/linkstr-react";
import type { ContactId } from "@linky-fit/linksync";
import {
  activeContactsGuideStep,
  type ContactsGuideScreen,
  type ContactsGuideVisit,
  followContactsGuide,
} from "@linky-fit/linky-core/lib/contacts";
import * as RCon from "@linky-fit/linky-core/react/contacts";
import { useSetting, useTranslation } from "@linky-fit/linky-core/react/misc";
import { useWalletBalance } from "@linky-fit/linky-core/react/wallet";
import {
  contactsAtom,
  contactsOnboardingHasBackedUpKeysAtom,
  contactsOnboardingHasPaidAtom,
  contactsOnboardingHasSentMessageAtom,
} from "@linky-fit/linky-core/state/contacts";
import { platformAtom } from "@linky-fit/linky-core/state/session";
import * as SSh from "@linky-fit/linky-core/state/shell";
import { topupAmountAtom } from "@linky-fit/linky-core/state/wallet";
import type { ContactsGuideKey } from "@linky-fit/linky-core/utils";
import {
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
} from "react";
import { useBeacon, useOnboardingBeacon } from "../beacon/useBeacon";
import { useContactsNavigate } from "../contacts/helpers";
import * as Nav from "../navigation/navigate";
import { topupInvoiceRequestAtom } from "../wallet/hooks";
export const useOnboardingFlags = () => {
  const { config } = Links.useAtomValue(platformAtom);
  return {
    cashuBalance: useWalletBalance(config.mainMintUrl).cashuBalance,
    contactsCount: Links.useAtomValue(contactsAtom).length,
    contactsOnboardingHasBackedUpKeys: Links.useAtomValue(
      contactsOnboardingHasBackedUpKeysAtom,
    ),
    contactsOnboardingHasPaid: Links.useAtomValue(
      contactsOnboardingHasPaidAtom,
    ),
    contactsOnboardingHasSentMessage: Links.useAtomValue(
      contactsOnboardingHasSentMessageAtom,
    ),
  };
};
export const useOnboardingTasks = () => {
  const { t } = useTranslation();
  const f = useOnboardingFlags();
  const extras = RCon.useContactsOnboardingExtras(useOnboardingBeacon());
  return useMemo(
    () => RCon.contactsOnboardingTasksOf({ ...extras, ...f, t }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      f.cashuBalance,
      f.contactsCount,
      f.contactsOnboardingHasBackedUpKeys,
      f.contactsOnboardingHasPaid,
      f.contactsOnboardingHasSentMessage,
      extras,
      t,
    ],
  );
};
export const useDismissChecklist = () => {
  const setDismissed = Links.useAtomSet(SSh.contactsOnboardingDismissedAtom);
  const persist = RCon.usePersistContactsOnboardingDismissed();
  const stop = RCon.useStopContactsGuide();
  return useCallback(() => {
    setDismissed(true);
    persist();
    stop();
  }, [persist, setDismissed, stop]);
};
export const useOnboardingProgress = (): void => {
  const { t } = useTranslation();
  RCon.useContactsOnboardingProgress({
    ...useOnboardingFlags(),
    beacon: useOnboardingBeacon(),
    contactsOnboardingDismissedSynced:
      useSetting("onboardingTutorial") === "dismissed",
    persistContactsOnboardingDismissed:
      RCon.usePersistContactsOnboardingDismissed(),
    routeKind: Nav.useCurrentRoute()?.kind ?? "",
    stopContactsGuide: RCon.useStopContactsGuide(),
    t,
  });
};
type ContactScreen = "chat" | "contact" | "contactEdit" | "contactPay";
const isContactScreen = (k: string): k is ContactScreen =>
  k === "chat" || k === "contact" || k === "contactEdit" || k === "contactPay";
export const useContactsTour = (
  contacts: ReadonlyArray<{ readonly id: ContactId }>,
  doneByTask: Partial<Record<ContactsGuideKey, boolean>>,
): void => {
  const registry = useContext(Links.RegistryContext);
  const route = Nav.useCurrentRoute();
  const salt = Links.useAtomValue(Nav.deviceSaltAtom);
  const [guide, setGuide] = Links.useAtom(SSh.contactsGuideAtom);
  const [targetId, setTargetId] = Links.useAtom(
    SSh.contactsGuideTargetContactIdAtom,
  );
  const stopGuide = RCon.useStopContactsGuide();
  const { push, reach } = Nav.useNavigate();
  const tabsAtBottom = Nav.useTabsAtBottom();
  const openNewContact = RCon.useOpenNewContactPage(
    useContactsNavigate({ kind: "contacts" }),
  );
  const routeContactId =
    route && isContactScreen(route.kind) && "id" in route
      ? (contacts.find(
          ({ id }) => Nav.paramId(route.kind, "id", id, salt) === route.id,
        )?.id ?? null)
      : null;
  const step = activeContactsGuideStep(guide)?.step ?? null;
  const show = useEffectEvent((screen: ContactsGuideScreen) => {
    if (route?.kind === screen) {
      const shown = targetId ?? routeContactId;
      if (isContactScreen(screen) && shown && shown !== routeContactId)
        push({ kind: screen, id: shown });
      return;
    }
    if (Nav.isTab(screen)) return Nav.openTab(screen, tabsAtBottom);
    if (screen === "contactNew") return openNewContact();
    if (isContactScreen(screen)) {
      const id = targetId ?? routeContactId ?? contacts[0]?.id ?? null;
      if (id) reach({ kind: screen, id });
      return;
    }
    if (screen === "topupInvoice") {
      registry.update(topupAmountAtom, (a) => (a.trim() ? a : "10000"));
      registry.set(
        topupInvoiceRequestAtom,
        Number.parseInt(registry.get(topupAmountAtom), 10),
      );
    }
    reach({ kind: screen });
  });
  const shownStepId = useRef<string | null>(null);
  useEffect(() => {
    if (step === null) {
      shownStepId.current = null;
      return;
    }
    if (shownStepId.current === step.id) return;
    shownStepId.current = step.id;
    show(step.route);
  }, [step]);
  const prevVisit = useRef<ContactsGuideVisit | null>(null);
  const routeKind = route?.kind ?? null;
  const beaconEnabled = useBeacon().enabled;
  useEffect(() => {
    const current = { kind: routeKind ?? "", contactId: routeContactId };
    const prev = prevVisit.current;
    prevVisit.current = current;
    if (!guide || !step) return;
    const follow = followContactsGuide({
      beaconEnabled,
      current,
      guide,
      prev,
      stepId: step.id,
      taskDone: doneByTask[guide.task] ?? false,
    });
    if (follow.targetContactId) setTargetId(follow.targetContactId);
    if (follow.step === null) stopGuide();
    else if (follow.step !== undefined) {
      const next = follow.step;
      setGuide((l) =>
        l && l.task === guide.task && l.step !== next
          ? { ...l, step: next }
          : l,
      );
    }
  }, [
    beaconEnabled,
    doneByTask,
    guide,
    routeContactId,
    routeKind,
    setGuide,
    setTargetId,
    step,
    stopGuide,
  ]);
  const targetGone =
    targetId !== null && !contacts.some(({ id }) => id === targetId);
  useEffect(() => {
    if (targetGone) stopGuide();
  }, [stopGuide, targetGone]);
};
