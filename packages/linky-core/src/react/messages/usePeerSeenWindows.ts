import { ContactId, type ConversationsRepository } from "@linky-fit/linksync";
import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { Effect, Schema } from "effect";
import { mergeSeenWindow } from "../../lib/observedReadState";
import { kvSeededAtom } from "../../state/platform";
import { currentPubkeyAtom } from "../../state/session/session";
import { readKvJson, writeKvJson } from "../../utils/storage";
import React from "react";
import type { PeerSeenWindow } from "../../lib/seenReceiptInbox";
import type { SentSeenReceipts } from "../../lib/sentSeenReceipts";
import { NO_WRITE, runWrite, type WriteOutcome } from "../../lib/storeWrite";
import { useLatest } from "../useLatest";

// The synced conversation holds one window. Keep earlier, disjoint receipts on this device.
const historyKey = "linky.previousSeenWindows";
const History = Schema.Record(
  Schema.String,
  Schema.Array(
    Schema.Struct({
      sinceSec: Schema.Int,
      seenUpToSec: Schema.Int,
    }),
  ),
);
const historyAtom = kvSeededAtom<typeof History.Type>(
  (kv) => readKvJson(kv, historyKey, History, {}),
  (kv, history) => writeKvJson(kv, historyKey, history),
);

export function usePreviousSeenWindows(contactId: string) {
  const me = useAtomValue(currentPubkeyAtom);
  return useAtomValue(historyAtom)[me + "/" + contactId];
}

interface PeerSeenContact {
  readonly id: string;
  readonly chatPeerSeenSinceSec?: number | null | undefined;
  readonly chatPeerSeenAtSec?: number | null | undefined;
}

interface UsePeerSeenWindowsParams {
  contacts: readonly PeerSeenContact[];
  conversations: ConversationsRepository;
  /** Where the windows of the receipts sent are kept across starts; without it only the positions live in memory, rebuilt from the echoes. */
  sentReceipts?: SentSeenReceipts | undefined;
}

/**
 * How far each peer has read the user's messages, as seen receipts report
 * it, and how far the user reported reading theirs. The inbox writes both;
 * the open chat's receipt sync reads the second.
 */
export const usePeerSeenWindows = ({
  contacts,
  conversations,
  sentReceipts,
}: UsePeerSeenWindowsParams) => {
  const me = useAtomValue(currentPubkeyAtom);
  const setHistory = useAtomSet(historyAtom);
  const contactsLatestRef = useLatest(contacts);
  const peerSeenWrittenByContactIdRef = React.useRef(
    new Map<string, PeerSeenWindow>(),
  );
  const sentUpToSecByPubkeyRef = React.useRef(new Map<string, number>());

  /** True once the receipt is kept across starts. */
  const recordSentSeenReceipt = React.useCallback(
    (peerPubkey: string, seenUpToSec: number, sinceSec: number): boolean => {
      const key = peerPubkey.trim();
      if (!key) return false;
      const sent = sentUpToSecByPubkeyRef.current;
      if (seenUpToSec > (sent.get(key) ?? 0)) sent.set(key, seenUpToSec);
      return sentReceipts?.record(key, { sinceSec, seenUpToSec }) ?? false;
    },
    [sentReceipts],
  );

  const getPeerSeenWindow = React.useCallback(
    (contactId: string): PeerSeenWindow | null => {
      const row = contactsLatestRef.current.find(
        (contact) => contact.id.trim() === contactId,
      );
      const sinceSec = row?.chatPeerSeenSinceSec ?? 0;
      const seenUpToSec = row?.chatPeerSeenAtSec ?? 0;
      const stored =
        sinceSec > 0 && seenUpToSec > sinceSec
          ? { sinceSec, seenUpToSec }
          : null;
      // The session-written window covers the gap until Evolu re-emits the row.
      const written = peerSeenWrittenByContactIdRef.current.get(contactId);
      if (!written) return stored;
      if (!stored) return written;
      return written.seenUpToSec >= stored.seenUpToSec ? written : stored;
    },
    [contactsLatestRef],
  );

  const advanceContactPeerSeen = React.useCallback(
    (contactId: string, seenWindow: PeerSeenWindow): Promise<WriteOutcome> => {
      const id = ContactId.fromUnknown(contactId);
      const atSec = seenWindow.seenUpToSec;
      if (!id.ok || !Number.isSafeInteger(atSec) || atSec <= 0) return NO_WRITE;
      const sinceSec =
        Number.isSafeInteger(seenWindow.sinceSec) && seenWindow.sinceSec > 0
          ? seenWindow.sinceSec
          : null;
      const previous = getPeerSeenWindow(contactId);
      const backfill = previous && atSec < previous.sinceSec;
      if (
        previous &&
        (backfill || previous.seenUpToSec < seenWindow.sinceSec)
      ) {
        const earlier = backfill ? seenWindow : previous;
        const key = me + "/" + contactId;
        setHistory((history) => ({
          ...history,
          [key]: mergeSeenWindow(history[key] ?? [], earlier),
        }));
        if (backfill) return NO_WRITE;
      }
      peerSeenWrittenByContactIdRef.current.set(contactId, seenWindow);
      const written = runWrite(
        Effect.flatMap(conversations.ensureDirect(id.value), (chat) =>
          conversations.setPeerSeen(chat.id, {
            sinceSec,
            atSec,
          }),
        ),
      );
      void written.then((outcome) => {
        if (outcome.ok) return;
        peerSeenWrittenByContactIdRef.current.delete(contactId);
        console.warn("[linky][conversations] peer seen write failed", outcome);
      });
      return written;
    },
    [conversations, getPeerSeenWindow, me, setHistory],
  );

  return {
    advanceContactPeerSeen,
    getPeerSeenWindow,
    recordSentSeenReceipt,
    sentUpToSecByPubkeyRef,
  };
};
