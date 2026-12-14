import type { Pubkey } from "@linky-fit/linkstr";
import {
  decodeNpubOnce,
  normalizePubkeyHex,
} from "@linky-fit/linky-core/lib/contactIdentity";
import type { ContactIdentityRowLike } from "@linky-fit/linky-core/types/appTypes";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { useSetConversationPinned } from "@linky-fit/linky-core/react/contacts/usePinnedConversations";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import type { SwipeAction } from "@linky-fit/ui";
import { useMemo } from "react";

export const conversationPeer = (contact: ContactIdentityRowLike) => {
  const npub = normalizeNpubIdentifier(contact.npub ?? "");
  return npub
    ? decodeNpubOnce(npub)
    : normalizePubkeyHex(contact.unknownPubkeyHex);
};

/** The list swipe and the keyboard-accessible header button share one action. */
export const usePinAction = (
  peers: readonly Pubkey[],
  pinned: boolean,
): SwipeAction | undefined => {
  const { t } = useTranslation();
  const setPinned = useSetConversationPinned();
  return useMemo(
    () =>
      peers.length === 0
        ? undefined
        : {
            icon: pinned ? "PinOff" : "Pin",
            label: t(pinned ? "conversationUnpin" : "conversationPin"),
            tone: "accent",
            onTrigger: () => void setPinned(peers, !pinned),
          },
    [peers, pinned, setPinned, t],
  );
};
