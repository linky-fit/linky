import {
  RegistryContext,
  useAtom,
  useAtomSet,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import type { ContactId } from "@linky-fit/linksync";
import {
  followContactsGuide,
  type ContactsGuideVisit,
} from "@linky-fit/linky-core/lib/contactsGuideFollow";
import {
  activeContactsGuideStep,
  type ContactsGuideScreen,
} from "@linky-fit/linky-core/lib/contactsGuideSteps";
import { useOpenNewContactPage } from "@linky-fit/linky-core/react/contacts/useContactActions";
import { useStopContactsGuide } from "@linky-fit/linky-core/react/guide/useContactsGuideControls";
import {
  contactsOnboardingTasksOf,
  useContactsOnboardingExtras,
  useContactsOnboardingProgress,
  usePersistContactsOnboardingDismissed,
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
import {
  contactsGuideAtom,
  contactsGuideTargetContactIdAtom,
  contactsOnboardingDismissedAtom,
} from "@linky-fit/linky-core/state/shell/guide";
import { topupAmountAtom } from "@linky-fit/linky-core/state/wallet/topup";
import type { ContactsGuideKey } from "@linky-fit/linky-core/types/appTypes";
import {
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
} from "react";
import { useBeacon, useOnboardingBeacon } from "../beacon/useBeacon";
import { useContactsNavigate } from "../contacts/useContactsNavigate";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import {
  openTab,
  useCurrentRoute,
  useNavigate,
  useTabsAtBottom,
} from "../navigation/navigate";
import { isTab, paramId } from "../navigation/routes";
import { topupInvoiceRequestAtom } from "../wallet/topupInvoiceRequest";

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

export const useOnboardingTasks = () => {
  const { t } = useTranslation();
  const f = useOnboardingFlags();
  const extras = useContactsOnboardingExtras(useOnboardingBeacon());
  return useMemo(
    () => contactsOnboardingTasksOf({ ...extras, ...f, t }),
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
  const setDismissed = useAtomSet(contactsOnboardingDismissedAtom);
  const persist = usePersistContactsOnboardingDismissed();
  const stop = useStopContactsGuide();
  return useCallback(() => {
    setDismissed(true);
    persist();
    stop();
  }, [persist, setDismissed, stop]);
};

export const useOnboardingProgress = (): void => {
  const { t } = useTranslation();
  useContactsOnboardingProgress({
    ...useOnboardingFlags(),
    beacon: useOnboardingBeacon(),
    contactsOnboardingDismissedSynced:
      useSetting("onboardingTutorial") === "dismissed",
    persistContactsOnboardingDismissed: usePersistContactsOnboardingDismissed(),
    routeKind: useCurrentRoute()?.kind ?? "",
    stopContactsGuide: useStopContactsGuide(),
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
  const registry = useContext(RegistryContext);
  const route = useCurrentRoute();
  const salt = useAtomValue(deviceSaltAtom);
  const [guide, setGuide] = useAtom(contactsGuideAtom);
  const [targetId, setTargetId] = useAtom(contactsGuideTargetContactIdAtom);
  const stopGuide = useStopContactsGuide();
  const { push, reach } = useNavigate();
  const tabsAtBottom = useTabsAtBottom();
  const openNewContact = useOpenNewContactPage(
    useContactsNavigate({ kind: "contacts" }),
  );
  const routeContactId =
    route && isContactScreen(route.kind) && "id" in route
      ? (contacts.find(
          ({ id }) => paramId(route.kind, "id", id, salt) === route.id,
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
    if (isTab(screen)) return openTab(screen, tabsAtBottom);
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
