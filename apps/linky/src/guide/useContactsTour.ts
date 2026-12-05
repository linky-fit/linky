import { useBeacon } from "../beacon/useBeacon";
import type { ContactId } from "@linky-fit/linksync";
import {
  RegistryContext,
  useAtom,
  useAtomValue,
} from "@linky-fit/linkstr-react";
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
  contactsGuideAtom,
  contactsGuideTargetContactIdAtom,
} from "@linky-fit/linky-core/state/shell/guide";
import { topupAmountAtom } from "@linky-fit/linky-core/state/wallet/topup";
import { useContext, useEffect, useEffectEvent, useRef } from "react";
import { useContactsNavigate } from "../contacts/useContactsNavigate";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import {
  openTab,
  useCurrentRoute,
  useNavigate,
  useTabsAtBottom,
} from "../navigation/navigate";
import { isTab, paramId, type Route } from "../navigation/routes";
import type { ContactsGuideKey } from "@linky-fit/linky-core/types/appTypes";
import { topupInvoiceRequestAtom } from "../wallet/topupInvoiceRequest";

/** The tutorial's sample top-up, so the tour can show a real invoice; a typed amount wins. */
const SAMPLE_TOPUP_AMOUNT = "10000";

type ContactScreen = "chat" | "contact" | "contactEdit" | "contactPay";

const isContactScreen = (kind: string): kind is ContactScreen =>
  kind === "chat" ||
  kind === "contact" ||
  kind === "contactEdit" ||
  kind === "contactPay";

/** The saved contact a route shows, found by its salted id among the device's contacts. */
const contactOfRoute = (
  route: Route | null,
  contacts: ReadonlyArray<{ readonly id: ContactId }>,
  salt: string,
): ContactId | null => {
  if (route === null || !isContactScreen(route.kind) || !("id" in route))
    return null;
  const kind = route.kind;
  return (
    contacts.find(({ id }) => paramId(kind, "id", id, salt) === route.id)?.id ??
    null
  );
};

/**
 * Runs the tour: opens each step's screen when the step becomes active,
 * follows the user's moves to the next step, and ends the tour once the
 * contact it leads to is gone. Mounted once by the shell.
 */
export const useContactsTour = ({
  contacts,
  doneByTask,
}: {
  /** The device's saved contacts, newest first. */
  readonly contacts: ReadonlyArray<{ readonly id: ContactId }>;
  /** The tasks the user has done, which end their tour. */
  readonly doneByTask: Partial<Record<ContactsGuideKey, boolean>>;
}): void => {
  const registry = useContext(RegistryContext);
  const route = useCurrentRoute();
  const salt = useAtomValue(deviceSaltAtom);
  const [guide, setGuide] = useAtom(contactsGuideAtom);
  const [targetContactId, setTargetContactId] = useAtom(
    contactsGuideTargetContactIdAtom,
  );
  const stopGuide = useStopContactsGuide();
  const { push, reach } = useNavigate();
  const tabsAtBottom = useTabsAtBottom();
  const openNewContactPage = useOpenNewContactPage(
    useContactsNavigate({ kind: "contacts" }),
  );
  const routeContactId = contactOfRoute(route, contacts, salt);
  const step = activeContactsGuideStep(guide)?.step ?? null;

  const show = useEffectEvent((screen: ContactsGuideScreen) => {
    if (route?.kind === screen) {
      const shown = targetContactId ?? routeContactId;
      if (isContactScreen(screen) && shown && shown !== routeContactId)
        push({ kind: screen, id: shown });
      return;
    }
    if (isTab(screen)) return openTab(screen, tabsAtBottom);
    if (screen === "contactNew") return openNewContactPage();
    if (isContactScreen(screen)) {
      const contactId =
        targetContactId ?? routeContactId ?? contacts[0]?.id ?? null;
      if (contactId) reach({ kind: screen, id: contactId });
      return;
    }
    if (screen === "topupInvoice") {
      registry.update(topupAmountAtom, (amount) =>
        amount.trim() ? amount : SAMPLE_TOPUP_AMOUNT,
      );
      registry.set(
        topupInvoiceRequestAtom,
        Number.parseInt(registry.get(topupAmountAtom), 10),
      );
    }
    reach({ kind: screen });
  });

  // Opens a step's screen only when the step becomes active, so the user's own moves (and back) are never undone.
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
    if (guide === null || step === null) return;
    const follow = followContactsGuide({
      beaconEnabled,
      current,
      guide,
      prev,
      stepId: step.id,
      taskDone: doneByTask[guide.task] ?? false,
    });
    if (follow.targetContactId) setTargetContactId(follow.targetContactId);
    if (follow.step === null) stopGuide();
    else if (follow.step !== undefined) {
      const next = follow.step;
      setGuide((latest) =>
        latest && latest.task === guide.task && latest.step !== next
          ? { ...latest, step: next }
          : latest,
      );
    }
  }, [
    beaconEnabled,
    doneByTask,
    guide,
    routeContactId,
    routeKind,
    setGuide,
    setTargetContactId,
    step,
    stopGuide,
  ]);

  const targetGone =
    targetContactId !== null &&
    !contacts.some(({ id }) => id === targetContactId);
  useEffect(() => {
    if (targetGone) stopGuide();
  }, [stopGuide, targetGone]);
};
