import { ContactId } from "@linky-fit/linksync";
import React from "react";
import { isLinkyContact } from "../../lib/feedbackContact";
import { FEEDBACK_CONTACT_NPUB } from "../../utils/constants";
import { useTranslation } from "../useTranslation";
import {
  useContactSummaries,
  type ContactSummary,
} from "./useContactSummaries";
import { useSaveNpubContact } from "./useSaveNpubContact";

export interface LinkyContact {
  /** The saved row, or a stand-in with the team's npub until `ensure` saves it. */
  readonly contact: ContactSummary;
  /** Saves (or restores) the contact and answers with its id; null while the store is not ready. */
  readonly ensure: () => ContactId | null;
  readonly saved: boolean;
}

/** The Linky team as a contact to pay, e.g. first in the recipient picker. */
export const useLinkyContact = (): LinkyContact => {
  const contacts = useContactSummaries();
  const saveNpubContact = useSaveNpubContact();
  const { t } = useTranslation();
  const existing = React.useMemo(
    () =>
      Array.from(contacts.values()).find(
        (contact) => isLinkyContact(contact) && !contact.deleted,
      ) ?? null,
    [contacts],
  );
  const contact = React.useMemo(
    (): ContactSummary =>
      existing ?? {
        deleted: false,
        id: "",
        lnAddress: null,
        name: t("appTitle"),
        npub: FEEDBACK_CONTACT_NPUB,
      },
    [existing, t],
  );
  const ensure = React.useCallback((): ContactId | null => {
    if (existing) return ContactId.orThrow(existing.id);
    return saveNpubContact(FEEDBACK_CONTACT_NPUB)?.contact.id ?? null;
  }, [existing, saveNpubContact]);
  return { contact, ensure, saved: existing !== null };
};
