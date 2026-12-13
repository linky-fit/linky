import type { Pubkey, RumorId } from "@linky-fit/linkstr";
import * as S from "@linky-fit/linksync";
import { useAtomSuspense, useAtomValue } from "@linky-fit/linkstr-react";
import { Effect } from "effect";
import { useEffect, useRef } from "react";
import { reportAppLog } from "../../inspector/appLog";
import { reactionKey, storedReactionKey } from "../../lib/reactionInbox";
import { allWrites, type WriteOutcome } from "../../lib/storeWrite";
import { chatWritesAtom } from "../../state/messages/chatWrites";
import * as RM from "../../state/messages/readModel";
import { trimString as tr } from "../../utils/validation";
import { useMessageWrites } from "./useMessageWrites";

const logRetract = (rumor: RumorId, reaction: S.ReactionId, pubkey: Pubkey) =>
  reportAppLog({
    tag: "reactions.retractionStored",
    summary: "Stored the removal of a reaction that has not arrived yet",
    links: { rumor, reaction, pubkey },
    payload: null,
  });
export const useInboxMessageState = (p: {
  conversations: S.ConversationsRepository;
  unknownSenders: S.UnknownSendersRepository;
}) => {
  const msgs = useAtomValue(RM.localMessagesAtom);
  const stored = useAtomValue(RM.storedReactionsAtom);
  const rxs = useAtomValue(RM.localReactionsAtom);
  const cw = useAtomSuspense(chatWritesAtom).value;
  const { removeNostrReaction: rm, ...writes } = useMessageWrites(p);
  const keysRef = useRef(new Set<string>());
  useEffect(() => cw.syncLatestMessages(msgs), [cw, msgs]);
  useEffect(() => void (keysRef.current = new Set(stored.seenKeys)), [stored]);
  return {
    ...writes,
    appendLocalNostrMessage: cw.appendLocalNostrMessage,
    chatWrites: cw,
    knownReactionKeysRef: keysRef,
    latestMessages: cw.latestMessages,
    nostrMessagesLocal: msgs,
    nostrReactionsLocal: rxs,
    updateLocalNostrMessage: cw.updateLocalNostrMessage,
    writtenOf: cw.writtenOf,
    softDeleteLocalNostrReactionsByWrapIds: (wrapIds: readonly string[]) => {
      const targets = new Set(wrapIds.map(tr).filter(Boolean));
      const ws: Array<Promise<WriteOutcome>> = [];
      for (const r of rxs) {
        const w = tr(r.wrapId);
        if (!targets.has(w)) continue;
        const k = storedReactionKey(r.reactorPubkey, w);
        if (k !== null) keysRef.current.add(k);
        ws.push(rm(r.id));
      }
      return allWrites(ws);
    },
    storeRetractedReaction: (rid: RumorId, pk: Pubkey) => {
      keysRef.current.add(reactionKey(pk, rid));
      const id = S.nostrReactionIdFor(rid, pk);
      const rx = p.conversations.reactions;
      const ins = rx.removeIfAbsent({ id, reactorPubkey: pk, wrapId: rid });
      const onIns = (ok: boolean) =>
        Effect.sync(() => ok && logRetract(rid, id, pk));
      const rec = () => Effect.tap(ins, onIns);
      const eff = rx.remove(id).pipe(Effect.catchTag("RowNotFound", rec));
      return cw.queueWrite("reaction retraction", eff);
    },
  };
};
