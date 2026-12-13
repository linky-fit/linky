import { ContactId } from "@linky-fit/linksync";
import { useMemo } from "react";
import { isLinkyContact } from "../../lib/feedbackContact";
import { FEEDBACK_CONTACT_NPUB as NPUB } from "../../utils/constants";
import { useTranslation } from "../useTranslation";
import * as CS from "./useContactSummaries";
import { useSaveNpubContact } from "./useSaveNpubContact";

export const useLinkyContact = () => {
  const cs = CS.useContactSummaries();
  const save = useSaveNpubContact();
  const { t } = useTranslation();
  const hit = useMemo(
    () => [...cs.values()].find((c) => isLinkyContact(c) && !c.deleted) ?? null,
    [cs],
  );
  const contact: CS.ContactSummary = hit ?? {
    deleted: false,
    id: "",
    lnAddress: null,
    name: t("appTitle"),
    npub: NPUB,
  };
  const ensure = (): ContactId | null =>
    hit ? ContactId.orThrow(hit.id) : (save(NPUB)?.contact.id ?? null);
  return { contact, ensure, saved: hit !== null };
};
