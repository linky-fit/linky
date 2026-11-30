import { ContactId, type ConversationsRepository } from "@linky-fit/linksync";
import { Effect } from "effect";
import React from "react";
import type { PeerSeenWindow } from "../../lib/seenReceiptInbox";
import type {
  OwnSeenReceiptSends,
  SentSeenReceipts,
} from "../../lib/sentSeenReceipts";
import { NO_WRITE, runWrite, type WriteOutcome } from "../../lib/storeWrite";
import { useLatest } from "../useLatest";

interface PeerSeenContact {
  readonly id: string;
  readonly chatPeerSeenSinceSec?: number | null | undefined;
  readonly chatPeerSeenAtSec?: number | null | undefined;
}

interface UsePeerSeenWindowsParams {
  contacts: readonly PeerSeenContact[];
  conversations: ConversationsRepository;
  /** Where the receipts sent are kept across starts; without it they live in memory, rebuilt from the echoes. */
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
  const contactsLatestRef = useLatest(contacts);
  const peerSeenWrittenByContactIdRef = React.useRef(
    new Map<string, PeerSeenWindow>(),
  );
  const sentUpToSecByPubkeyRef = React.useMemo(
    () => ({ current: new Map(sentReceipts?.entries()) }),
    [sentReceipts],
  );

  // Kept positions come from the sends' own results, so the echoes must tell this device's sends apart.
  const ownSeenReceiptSends = React.useMemo(
    (): OwnSeenReceiptSends | undefined =>
      sentReceipts === undefined ? undefined : new Map(),
    [sentReceipts],
  );

  /** True once the receipt is kept across starts. */
  const recordSentSeenReceipt = React.useCallback(
    (peerPubkey: string, seenUpToSec: number): boolean => {
      const key = peerPubkey.trim();
      if (!key) return false;
      const sent = sentUpToSecByPubkeyRef.current;
      if (seenUpToSec > (sent.get(key) ?? 0)) sent.set(key, seenUpToSec);
      return sentReceipts?.record(key, seenUpToSec) ?? false;
    },
    [sentReceipts, sentUpToSecByPubkeyRef],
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
    [conversations],
  );

  return {
    advanceContactPeerSeen,
    getPeerSeenWindow,
    ownSeenReceiptSends,
    recordSentSeenReceipt,
    sentUpToSecByPubkeyRef,
  };
};
