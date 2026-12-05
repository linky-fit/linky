import { FEEDBACK_CONTACT_NPUB } from "../utils/constants";

/** Whether the contact is the Linky team, the recipient of feedback and support. */
export const isLinkyContact = (contact: {
  readonly npub?: string | null | undefined;
}): boolean => (contact.npub ?? "").trim() === FEEDBACK_CONTACT_NPUB;
