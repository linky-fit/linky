import { decodeNpub, identityFromNsec, WrapId } from "@linky-fit/linkstr";
import { useAtomValue, useLinkstrCommands } from "@linky-fit/linkstr-react";
import { buildUnknownContactId } from "@linky-fit/linky-core/lib/contactIdentity";
import {
  inboxPeerPubkey,
  readNotificationOpenTarget,
} from "@linky-fit/linky-core/lib/notificationOpenTarget";
import { operatorTransferUpdate } from "@linky-fit/linky-core/lib/onchainOperator";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { Exit, Schema } from "effect";
import { useCallback } from "react";
import { useNavigate } from "../navigation/navigate";

const isWrapId = Schema.is(WrapId);

/**
 * Opens the conversation or on-chain transfer a tapped notification is about,
 * as the Vite app decides it: the sender's chat when the target names a
 * contact, otherwise what the fetched wrap holds. Resolves the screen opened,
 * or null when the target leaves it to the notification's tab.
 */
export const useOpenNotification = () => {
  const currentNsec = useAtomValue(currentNsecAtom);
  const contacts = useAtomValue(contactsAtom);
  const operator = useAtomValue(platformAtom).config.onchainOperator;
  const { fetchWrapEvent } = useLinkstrCommands();
  const { push } = useNavigate();

  return useCallback(
    async (detail: unknown): Promise<"chat" | "onchainTransfer" | null> => {
      const target = readNotificationOpenTarget(detail);
      const myPubkey = currentNsec
        ? identityFromNsec(currentNsec)?.pubkey
        : null;
      if (target === null || target.recipientPubkey !== myPubkey) return null;

      const knownContactId = (peerPubkey: string) =>
        contacts.find(
          (contact) =>
            decodeNpub(normalizeNpubIdentifier(contact.npub ?? "") ?? "") ===
            peerPubkey,
        )?.id ?? null;
      const sender =
        target.senderPubkey === null
          ? null
          : knownContactId(target.senderPubkey);
      if (sender !== null) {
        push({ kind: "chat", id: sender });
        return "chat";
      }
      if (!isWrapId(target.outerEventId)) return null;

      const fetched = await fetchWrapEvent({ wrapId: target.outerEventId });
      if (
        Exit.isFailure(fetched) ||
        fetched.value === null ||
        fetched.value._tag === "WrapDropped"
      )
        return null;
      const event = fetched.value;
      const transfer =
        event._tag === "AppMessageReceived"
          ? operatorTransferUpdate(event, operator?.pubkey ?? null)
          : null;
      if (transfer !== null) {
        push({ kind: "onchainTransfer", id: transfer.transferId });
        return "onchainTransfer";
      }
      const peerPubkey = inboxPeerPubkey(event);
      const contactId =
        peerPubkey === null
          ? null
          : (knownContactId(peerPubkey) ?? buildUnknownContactId(peerPubkey));
      if (contactId === null) return null;
      push({ kind: "chat", id: contactId });
      return "chat";
    },
    [contacts, currentNsec, fetchWrapEvent, operator, push],
  );
};
