import { encodeNpub } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import {
  normalizePubkeyHex,
  readUnknownContactIdPubkey,
} from "../../lib/contactIdentity";
import { blockListAtom } from "../../state/contacts/blockList";
import { unknownNamesAtom } from "../../state/contacts/chatContacts";
import { currentPubkeyAtom } from "../../state/session/session";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import {
  useContacts,
  useDisplayContacts,
  type ChatSelectedContact,
  type DisplayContact,
} from "./useDisplayContacts";

/** The peer of conversation `chatId`, saved or not; null without one. */
export const useChatContactById = (
  chatId: string | null,
): ChatSelectedContact | null => {
  const { displayContactById, unknownContactOf } = useDisplayContacts();
  const contacts = useContacts();
  const selectedContact = React.useMemo(
    () =>
      chatId
        ? (contacts.find((contact) => contact.id === chatId) ?? null)
        : null,
    [contacts, chatId],
  );
  const unknownNames = useAtomValue(unknownNamesAtom);
  const blockList = useAtomValue(blockListAtom);
  const ownPubkey = useAtomValue(currentPubkeyAtom);
  return React.useMemo(() => {
    const id = (chatId ?? "").trim();
    if (!id) return null;

    // A chat the user opens with someone who is not a contact has no messages yet.
    const newUnknown = (): DisplayContact | null => {
      const pubkey = readUnknownContactIdPubkey(id);
      if (!pubkey || pubkey === ownPubkey || blockList.includes(pubkey)) {
        return null;
      }
      const npub = encodeNpub(pubkey);
      return unknownContactOf({
        id,
        npub,
        unknownPubkeyHex: pubkey,
        profileName: unknownNames[npub] ?? null,
      });
    };
    const source = displayContactById.get(id) ?? newUnknown();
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
    chatId,
    displayContactById,
    ownPubkey,
    selectedContact,
    unknownContactOf,
    unknownNames,
  ]);
};
