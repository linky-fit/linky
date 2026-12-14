import { pinnedConversationPeers } from "@linky-fit/linksync";
import type { Pubkey } from "@linky-fit/linkstr";
import { RegistryContext, useAtomValue } from "@linky-fit/linkstr-react";
import { Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
import { runWrite, type WriteOutcome } from "../../lib/storeWrite";
import { liveAtom } from "../../state/session/live";
import { pinnedConversationsRepositoryAtom } from "../../state/session/store";
import { liveRowsAtom } from "../../state/contacts/readModel";

const pinnedConversationRowsAtom = liveRowsAtom(
  liveAtom(pinnedConversationsRepositoryAtom, (pinned) => pinned),
);

/** The pinned conversations as `pinnedConversationPeers` keys; a row still arriving column by column is skipped. */
export const pinnedConversationKeysAtom = Atom.readable(
  (get): ReadonlySet<string> =>
    new Set(
      get(pinnedConversationRowsAtom).flatMap(({ peers }) =>
        peers === null ? [] : [peers],
      ),
    ),
);

export { pinnedConversationPeers };

/**
 * Pins the conversation with `peers` to the top of the contacts tab on every
 * device, or unpins it. The store is looked up on the swipe, so every row of
 * the list does not wait for it; before it opens, the swipe writes nothing.
 */
export const useSetConversationPinned = (): ((
  peers: readonly Pubkey[],
  pinned: boolean,
) => Promise<WriteOutcome | null>) => {
  const registry = React.useContext(RegistryContext);
  return React.useCallback(
    async (peers, pinned) => {
      const repository = Option.getOrNull(
        AsyncResult.value(registry.get(pinnedConversationsRepositoryAtom)),
      );
      if (!repository) return null;
      const outcome = await runWrite(repository.setPinned(peers, pinned));
      if (outcome.ok)
        reportAppLog({
          tag: pinned ? "conversations.pinned" : "conversations.unpinned",
          summary: pinned
            ? "Pinned a conversation to the top"
            : "Unpinned a conversation",
          payload: { peers: peers.length },
        });
      return outcome;
    },
    [registry],
  );
};

/** Whether the conversation with `peers` is pinned. */
export const useConversationPinned = (peers: readonly Pubkey[]): boolean =>
  useAtomValue(pinnedConversationKeysAtom).has(pinnedConversationPeers(peers));
