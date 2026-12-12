import type { ContactId } from "@linky-fit/linksync";
import { CONTACTS_ONBOARDING_DISMISSED_STORAGE_KEY } from "../../utils/constants";
import type { ContactsGuideKey } from "../../types/appTypes";
import { keep, kvSeededAtom } from "../platform";
export interface ContactsGuideState {
  readonly doneAtStart: boolean;
  readonly step: number;
  readonly task: ContactsGuideKey;
}
export const contactsGuideAtom = keep<ContactsGuideState | null>(null);
export const contactsGuideTargetContactIdAtom = keep<ContactId | null>(null);
export const contactsGuideHighlightRectAtom = keep<{
  readonly height: number;
  readonly left: number;
  readonly top: number;
  readonly width: number;
} | null>(null);
export const contactsOnboardingDismissedAtom = kvSeededAtom(
  (kv) => kv.getItem(CONTACTS_ONBOARDING_DISMISSED_STORAGE_KEY) === "1",
  (kv, dismissed) => {
    if (dismissed) kv.setItem(CONTACTS_ONBOARDING_DISMISSED_STORAGE_KEY, "1");
  },
);
export const contactsOnboardingCelebratingAtom = keep(false);
