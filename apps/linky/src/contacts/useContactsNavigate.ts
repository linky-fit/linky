import type { ContactsNavigate } from "@linky-fit/linky-core/react/contacts/contactsDestination";
import { useCallback } from "react";
import {
  goBack,
  openTab,
  useNavigate,
  useTabsAtBottom,
} from "../navigation/navigate";
import type { Route } from "../navigation/routes";

/**
 * Opens where a contacts action leaves the user from the screen on `from`: a
 * tab unwinds the stack, a saved edit returns to its contact, and a form gives
 * way to the contact it found.
 */
export const useContactsNavigate = (from: Route): ContactsNavigate => {
  const { push, replace } = useNavigate();
  const tabsAtBottom = useTabsAtBottom();
  return useCallback(
    (destination) => {
      switch (destination.kind) {
        case "contacts":
        case "profile":
          openTab(destination.kind, tabsAtBottom);
          return;
        case "contact":
          if (from.kind === "contactEdit") goBack(from);
          else if (from.kind === "contactNew") replace(destination);
          else push(destination);
          return;
        case "contactNew":
        case "contactPay":
        case "chat":
          push(destination);
      }
    },
    [from, push, replace, tabsAtBottom],
  );
};
