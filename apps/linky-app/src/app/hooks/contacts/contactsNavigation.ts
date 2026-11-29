import type { ContactsNavigate } from "@linky-fit/linky-core/react/contacts/contactsDestination";
import {
  useContactEditorParams as useContactEditorParamsFor,
  type ContactEditorScreen,
} from "@linky-fit/linky-core/react/contacts/useContactEditor";
import { navigateTo } from "../../../hooks/useRouting";
import type { Route } from "../../../types/route";
import { routeContactId } from "./useRouteContacts";

/** Opens where a contacts action leaves the user, by its hash route. */
export const navigateToContactsDestination: ContactsNavigate = (destination) =>
  navigateTo(
    destination.kind === "contacts" ||
      destination.kind === "contactNew" ||
      destination.kind === "profile"
      ? { route: destination.kind }
      : destination.kind === "chat"
        ? { route: "chat", id: destination.id }
        : { route: destination.kind, id: destination.id },
  );

const editorScreenOf = (route: Route): ContactEditorScreen =>
  route.kind === "contactNew" || route.kind === "contactEdit"
    ? route.kind
    : "other";

/** The editor's inputs for the contact the route is about. */
export const useContactEditorParams = (route: Route) =>
  useContactEditorParamsFor({
    screen: editorScreenOf(route),
    selectedContactId: routeContactId(route),
    navigate: navigateToContactsDestination,
  });
