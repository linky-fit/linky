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

export const useOpenNotification = () => {
  const currentNsec = useAtomValue(currentNsecAtom);
  const contacts = useAtomValue(contactsAtom);
  const operator = useAtomValue(platformAtom).config.onchainOperator;
  const { fetchWrapEvent } = useLinkstrCommands();
  const { push } = useNavigate();

  return useCallback(
    async (detail: unknown): Promise<"chat" | "onchainTransfer" | null> => {
      const target = readNotificationOpenTarget(detail);
      const myPub = currentNsec ? identityFromNsec(currentNsec)?.pubkey : null;
      if (!target || target.recipientPubkey !== myPub) return null;

      const knownId = (pub: string) =>
        contacts.find(
          (c) =>
            decodeNpub(normalizeNpubIdentifier(c.npub ?? "") ?? "") === pub,
        )?.id ?? null;
      const sender = target.senderPubkey ? knownId(target.senderPubkey) : null;
      if (sender) return (push({ kind: "chat", id: sender }), "chat");
      if (!isWrapId(target.outerEventId)) return null;

      const fetched = await fetchWrapEvent({ wrapId: target.outerEventId });
      if (
        Exit.isFailure(fetched) ||
        !fetched.value ||
        fetched.value._tag === "WrapDropped"
      )
        return null;
      const ev = fetched.value;
      const transfer =
        ev._tag === "AppMessageReceived"
          ? operatorTransferUpdate(ev, operator?.pubkey ?? null)
          : null;
      if (transfer)
        return (
          push({ kind: "onchainTransfer", id: transfer.transferId }),
          "onchainTransfer"
        );
      const peer = inboxPeerPubkey(ev);
      const id = peer ? (knownId(peer) ?? buildUnknownContactId(peer)) : null;
      if (!id) return null;
      push({ kind: "chat", id });
      return "chat";
    },
    [contacts, currentNsec, fetchWrapEvent, operator, push],
  );
};
