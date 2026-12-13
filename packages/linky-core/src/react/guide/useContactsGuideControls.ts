import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import { useCallback } from "react";
import * as Steps from "../../lib/contactsGuideSteps";
import * as G from "../../state/shell/guide";
import type { ContactsGuideKey } from "../../types/appTypes";
import { useRegistry } from "../helpers";

const GUIDE = G.contactsGuideAtom;
const TARGET = G.contactsGuideTargetContactIdAtom;
export const useStartContactsGuide = () => {
  const r = useRegistry();
  return (task: ContactsGuideKey, doneAtStart = false) => (
    r.set(TARGET, null),
    r.set(GUIDE, { doneAtStart, task, step: 0 })
  );
};
export const useStopContactsGuide = () => {
  const r = useRegistry();
  return useCallback(() => (r.set(TARGET, null), r.set(GUIDE, null)), [r]);
};
export const useContactsGuideOverlay = () => {
  const [g, set] = useAtom(GUIDE);
  const highlightRect = useAtomValue(G.contactsGuideHighlightRectAtom);
  const stop = useStopContactsGuide();
  const back = () => set((p) => p && { ...p, step: Math.max(p.step - 1, 0) });
  const next = () =>
    set((p) => {
      if (!p) return p;
      const max = Math.max(Steps.CONTACTS_GUIDE_STEPS[p.task].length - 1, 0);
      return p.step >= max ? null : { ...p, step: p.step + 1 };
    });
  const activeStep = Steps.activeContactsGuideStep(g);
  return { activeStep, back, highlightRect, next, stop };
};
