import type { ContactId } from "@linky-fit/linksync";
import { keep } from "../platform";
export interface NavIntents {
  readonly cashuTokensBackTo: "advanced" | null;
  readonly contactPayBackToChat: ContactId | null;
  readonly evoluDataBackTo: "advanced" | null;
  readonly openSavedContactNpub: string | null;
  readonly openFeedbackChat: boolean;
}
export const navIntentsAtom = keep<NavIntents>({
  cashuTokensBackTo: null,
  contactPayBackToChat: null,
  evoluDataBackTo: null,
  openFeedbackChat: false,
  openSavedContactNpub: null,
});
