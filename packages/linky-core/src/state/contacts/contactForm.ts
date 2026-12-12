import type { ContactId } from "@linky-fit/linksync";
import type { ContactFormState, ContactNewStep } from "../../types/appTypes";
import { keep } from "../platform";
export interface ContactSuggestionCandidate {
  lnAddress: string;
  name: string;
  npub: string;
  pictureUrl: string | null;
  query: string;
  displayLnAddress: string;
}
export interface ContactFormDraft {
  readonly form: ContactFormState;
  readonly editingId: ContactId | null;
  readonly initial: {
    readonly groups: string[];
    readonly id: ContactId;
    readonly lnAddress: string;
    readonly name: string;
    readonly npub: string;
  } | null;
  readonly saving: boolean;
}
export const makeEmptyContactForm = (): ContactFormState => ({
  name: "",
  npub: "",
  lnAddress: "",
  groups: [],
});
export const contactFormAtom = keep<ContactFormDraft>({
  form: makeEmptyContactForm(),
  editingId: null,
  initial: null,
  saving: false,
});
export const contactNewStepAtom = keep<ContactNewStep>("search");
export const contactNewPrefillAtom = keep<{
  readonly lnAddress: string;
  readonly npub: string | null;
  readonly suggestedName: string | null;
} | null>(null);
export const recentlyAddedContactIdAtom = keep<ContactId | null>(null);
export const contactSuggestionsAtom = keep<
  ReadonlyArray<ContactSuggestionCandidate>
>([]);
export const dedupeContactsBusyAtom = keep(false);
