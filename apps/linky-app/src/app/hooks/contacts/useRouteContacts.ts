import React from "react";
import {
  useContacts,
  type ChatSelectedContact,
} from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useChatContactById } from "@linky-fit/linky-core/react/contacts/useChatContact";
import type { Route } from "../../../types/route";

export const routeContactId = (route: Route): string | null =>
  route.kind === "contact" ||
  route.kind === "contactEdit" ||
  route.kind === "contactPay" ||
  route.kind === "chat"
    ? route.id
    : route.kind === "bankPaymentOffer"
      ? route.chatId
      : null;

/** The saved contact the route is about, if any. */
export const useRouteContact = (route: Route) => {
  const contacts = useContacts();
  const id = routeContactId(route);
  return React.useMemo(
    () => (id ? (contacts.find((contact) => contact.id === id) ?? null) : null),
    [contacts, id],
  );
};

/** The peer of the conversation the route shows, saved or not. */
export const useChatContact = (route: Route): ChatSelectedContact | null =>
  useChatContactById(
    route.kind === "chat"
      ? route.id
      : route.kind === "bankPaymentOffer"
        ? route.chatId
        : null,
  );

/** The contact screens' view of the saved contact the route is about. */
export const useRoutePeopleContact = (route: Route) => {
  const selectedContact = useRouteContact(route);
  const routeContactId =
    route.kind === "contact" ||
    route.kind === "contactEdit" ||
    route.kind === "contactPay"
      ? route.id
      : null;
  return React.useMemo(() => {
    if (!selectedContact || !routeContactId) return null;

    return {
      archivedAtSec:
        typeof selectedContact.archivedAtSec === "number" ||
        typeof selectedContact.archivedAtSec === "string"
          ? selectedContact.archivedAtSec
          : null,
      groupName:
        typeof selectedContact.groupName === "string"
          ? selectedContact.groupName
          : null,
      groupNamesJson:
        typeof selectedContact.groupNamesJson === "string"
          ? selectedContact.groupNamesJson
          : null,
      id: routeContactId,
      lnAddress:
        typeof selectedContact.lnAddress === "string"
          ? selectedContact.lnAddress
          : null,
      name:
        typeof selectedContact.name === "string" ? selectedContact.name : null,
      npub:
        typeof selectedContact.npub === "string" ? selectedContact.npub : null,
    };
  }, [routeContactId, selectedContact]);
};
