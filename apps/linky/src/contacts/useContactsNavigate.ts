import { useAtomValue } from "@linky-fit/linkstr-react";
import type { ContactsNavigate } from "@linky-fit/linky-core/react/contacts/contactsDestination";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { useCallback } from "react";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import {
  useGoBack,
  useNavigate,
  useReadCurrentRoute,
} from "../navigation/navigate";
import { paramId, type Route } from "../navigation/routes";
import { useContactConversation } from "./useContactConversation";

/**
 * Opens where a contacts action leaves the user from the screen on `from`: a
 * tab unwinds the stack, a saved edit goes back as the edit page does, and a form gives
 * way to the contact it found, such as a saved duplicate. The list beside
 * the stack replaces a contact form on top, so two forms never share the draft.
 */
export const useContactsNavigate = (from: Route): ContactsNavigate => {
  const { openTab, push, replace } = useNavigate();
  const goBack = useGoBack();
  const conversationOf = useContactConversation();
  const contacts = useAtomValue(contactsAtom);
  const readCurrentRoute = useReadCurrentRoute();
  const salt = useAtomValue(deviceSaltAtom);
  return useCallback(
    (destination) => {
      const topKind = readCurrentRoute()?.kind;
      const open =
        from.kind === "contacts" &&
        (topKind === "contactEdit" || topKind === "contactNew")
          ? replace
          : push;
      switch (destination.kind) {
        case "contacts":
          if (topKind !== "settingsContacts") goBack(from, destination);
          return;
        case "profile":
          openTab(destination.kind);
          return;
        case "contact":
          if (
            from.kind === "contactEdit" &&
            paramId("contactEdit", "id", destination.id, salt) === from.id
          )
            goBack(
              from,
              conversationOf({
                id: destination.id,
                npub: contacts.find(({ id }) => id === destination.id)?.npub,
              }) ?? undefined,
            );
          else if (from.kind === "contactEdit" || from.kind === "contactNew")
            replace(destination);
          else open(destination);
          return;
        case "contactNew":
        case "contactPay":
        case "chat":
          open(destination);
      }
    },
    [
      contacts,
      conversationOf,
      from,
      goBack,
      openTab,
      push,
      readCurrentRoute,
      replace,
      salt,
    ],
  );
};
