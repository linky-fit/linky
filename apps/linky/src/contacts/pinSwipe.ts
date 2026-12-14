import type { Pubkey } from "@linky-fit/linkstr";
import { useSetConversationPinned } from "@linky-fit/linky-core/react/contacts/usePinnedConversations";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import type { SwipeAction } from "@linky-fit/ui";
import { useMemo } from "react";

/** The swipe that pins the conversation with `peers` to the top of the list, or unpins it; none without a peer. */
export const usePinSwipe = (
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
