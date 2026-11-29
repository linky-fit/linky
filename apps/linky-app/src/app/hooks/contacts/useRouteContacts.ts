import { encodeNpub } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import {
  normalizePubkeyHex,
  readUnknownContactIdPubkey,
} from "@linky-fit/linky-core/lib/contactIdentity";
import {
  useContacts,
  useDisplayContacts,
  type ChatSelectedContact,
  type DisplayContact,
} from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { blockListAtom } from "@linky-fit/linky-core/state/contacts/blockList";
import { unknownNamesAtom } from "@linky-fit/linky-core/state/contacts/chatContacts";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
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
export const useChatContact = (route: Route): ChatSelectedContact | null => {
  const { displayContactById, unknownContactOf } = useDisplayContacts();
  const selectedContact = useRouteContact(route);
  const unknownNames = useAtomValue(unknownNamesAtom);
  const blockList = useAtomValue(blockListAtom);
  const ownPubkey = useAtomValue(currentPubkeyAtom);
  return React.useMemo(() => {
    if (route.kind !== "chat" && route.kind !== "bankPaymentOffer") return null;

    const chatId = (route.kind === "chat" ? route.id : route.chatId).trim();
    if (!chatId) return null;

    // A chat the user opens with someone who is not a contact has no messages yet.
    const newUnknown = (): DisplayContact | null => {
      const pubkey = readUnknownContactIdPubkey(chatId);
      if (!pubkey || pubkey === ownPubkey || blockList.includes(pubkey)) {
        return null;
      }
      const npub = encodeNpub(pubkey);
      return unknownContactOf({
        id: chatId,
        npub,
        unknownPubkeyHex: pubkey,
        profileName: unknownNames[npub] ?? null,
      });
    };
    const source = displayContactById.get(chatId) ?? newUnknown();
    if (!source) return null;

    const normalizedId = (source.id ?? "").trim();
    if (!normalizedId) return null;

    const normalizedNpub = normalizeNpubIdentifier(source.npub ?? "");
    const normalizedUnknownPubkeyHex = normalizePubkeyHex(
      source.unknownPubkeyHex,
    );
    const sourceGroupName = (source.groupName ?? "").trim();
    const isUnknownContact = source.isUnknownContact === true;

    return {
      id: normalizedId,
      ...(sourceGroupName ? { groupName: sourceGroupName } : {}),
      ...(source.name !== undefined
        ? { name: (source.name ?? "").trim() || null }
        : {}),
      ...(source.lnAddress !== undefined
        ? { lnAddress: (source.lnAddress ?? "").trim() || null }
        : {}),
      ...(normalizedNpub ? { npub: normalizedNpub } : {}),
      ...(normalizedUnknownPubkeyHex
        ? { unknownPubkeyHex: normalizedUnknownPubkeyHex }
        : {}),
      ...(isUnknownContact ? { isUnknownContact: true } : {}),
      ...(selectedContact?.chatPeerSeenSinceSec != null &&
      selectedContact.chatPeerSeenAtSec != null
        ? {
            chatPeerSeenSinceSec: selectedContact.chatPeerSeenSinceSec,
            chatPeerSeenAtSec: selectedContact.chatPeerSeenAtSec,
          }
        : {}),
    };
  }, [
    blockList,
    displayContactById,
    ownPubkey,
    route,
    selectedContact,
    unknownContactOf,
    unknownNames,
  ]);
};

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
