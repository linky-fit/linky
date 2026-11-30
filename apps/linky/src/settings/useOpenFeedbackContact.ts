import { useLinkyContact } from "@linky-fit/linky-core/react/contacts/useLinkyContact";
import type { ContactId } from "@linky-fit/linksync";
import { useCallback, useEffect, useRef } from "react";
import { useNavigate } from "../navigation/navigate";

/**
 * Opens the conversation with the Linky team, saving the contact first; a
 * contact saved just now opens once its row is read back, since the chat
 * screen resolves its contact from the list.
 */
export const useOpenFeedbackContact = (): (() => void) => {
  const { push } = useNavigate();
  const linky = useLinkyContact();
  const pending = useRef<ContactId | null>(null);
  useEffect(() => {
    const id = pending.current;
    if (id === null || linky.contact.id !== id) return;
    pending.current = null;
    push({ kind: "chat", id });
  }, [linky.contact.id, push]);
  return useCallback(() => {
    const id = linky.ensure();
    if (id === null) return;
    if (linky.saved) push({ kind: "chat", id });
    else pending.current = id;
  }, [linky, push]);
};
