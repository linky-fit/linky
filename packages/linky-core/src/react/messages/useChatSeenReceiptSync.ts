import {
  ClientId,
  decodeNpub,
  SeenReceiptDraft,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { useLinkstrCommands } from "@linky-fit/linkstr-react";
import { Exit } from "effect";
import React from "react";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { makeLocalId } from "../../utils/validation";
import type { OwnSeenReceiptSends } from "../../lib/sentSeenReceipts";
import type {
  LocalNostrMessage,
  RouteWithOptionalId,
} from "../../types/appTypes";
import { resolveSeenReceiptAdvance } from "../../lib/chatSeenReceipt";
import { summarizeConversationReadTimes } from "../../lib/chatUnread";
import { seenReceiptUpTo } from "../../lib/observedReadState";

interface SeenReceiptContact {
  id?: string | null;
  npub?: string | null | undefined;
}

interface UseChatSeenReceiptSyncParams {
  chatMessages: readonly LocalNostrMessage[];
  documentVisible: boolean;
  /** Receipts-enabled baseline; null or 0 means the toggle is off. */
  seenReceiptsEnabledAtSec: number | null;
  route: RouteWithOptionalId;
  selectedContact: SeenReceiptContact | null;
  /** "Already reported up to" per peer pubkey, echo-seeded by the inbox. */
  sentUpToSecByPubkeyRef: React.MutableRefObject<Map<string, number>>;
  /** Called once a receipt reached the peer, to keep it across starts; true once kept. */
  recordSentSeenReceipt?: (peerPubkey: string, seenUpToSec: number) => boolean;
  /** Where each send is registered by client id, so its echo waits for its result. */
  ownSends?: OwnSeenReceiptSends | undefined;
  /** Looks again once a send succeeds, sending a position that advanced while it ran. */
  recheckAfterSend?: boolean;
  /** Publishes the copy to ourselves only after a relay accepted the peer's, so its echo on any device proves delivery. */
  recipientFirst?: boolean;
  /** The rows on screen during this visit; when given, the receipt covers only what `seenReceiptUpTo` counts seen. */
  observedIds?: ReadonlySet<string> | undefined;
}

/**
 * Reports the read cursor to the peer while their chat is open in a visible
 * tab. A failed send rolls the sent-cursor back so any later trigger (new
 * message, refocus, route re-entry) retries with a superseding receipt.
 */
export const useChatSeenReceiptSync = ({
  chatMessages,
  documentVisible,
  seenReceiptsEnabledAtSec,
  route,
  selectedContact,
  sentUpToSecByPubkeyRef,
  recordSentSeenReceipt,
  ownSends,
  recheckAfterSend = false,
  recipientFirst = false,
  observedIds,
}: UseChatSeenReceiptSyncParams): void => {
  const { sendSeenReceipt } = useLinkstrCommands();
  const inFlightRef = React.useRef(false);
  const [sendsSucceeded, countSuccess] = React.useReducer(
    (count: number) => count + 1,
    0,
  );

  React.useEffect(() => {
    if (!documentVisible || route.kind !== "chat" || !selectedContact) return;
    const contactId = (selectedContact.id ?? "").trim();
    if (!contactId || contactId !== (route.id ?? "").trim()) return;

    const enabledAtSec = Math.floor(seenReceiptsEnabledAtSec ?? 0);
    if (enabledAtSec <= 0) return;

    const npub = normalizeNpubIdentifier(selectedContact.npub ?? "");
    const peerPubkey = npub ? decodeNpub(npub) : null;
    if (!peerPubkey) return;

    const sentByPubkey = sentUpToSecByPubkeyRef.current;
    const lastSentUpToSec = sentByPubkey.get(peerPubkey) ?? 0;
    // The peer marks only what is after the receipt's `sinceSec`, so older messages hold nothing.
    const target =
      observedIds === undefined
        ? resolveSeenReceiptAdvance(
            summarizeConversationReadTimes(chatMessages),
            lastSentUpToSec,
            enabledAtSec,
          )
        : seenReceiptUpTo(
            chatMessages,
            observedIds,
            Math.max(lastSentUpToSec, enabledAtSec),
          );
    if (target === null || inFlightRef.current) return;

    inFlightRef.current = true;
    sentByPubkey.set(peerPubkey, target);
    const clientId =
      ownSends === undefined ? undefined : ClientId.make(makeLocalId());
    const settled = sendSeenReceipt(
      new SeenReceiptDraft({
        to: peerPubkey,
        sinceSec: UnixSeconds.make(enabledAtSec),
        seenUpToSec: UnixSeconds.make(target),
        ...(clientId === undefined ? {} : { clientId }),
        ...(recipientFirst ? { recipientFirst } : {}),
      }),
    ).then((exit) => {
      inFlightRef.current = false;
      // Success means a relay accepted the copy to the peer.
      if (Exit.isSuccess(exit)) {
        if (recheckAfterSend) countSuccess();
        return recordSentSeenReceipt?.(peerPubkey, target) ?? false;
      }
      // Roll back only our own optimistic bump; an echo may have raced past it.
      if (sentByPubkey.get(peerPubkey) === target) {
        if (lastSentUpToSec > 0) sentByPubkey.set(peerPubkey, lastSentUpToSec);
        else sentByPubkey.delete(peerPubkey);
      }
      return true;
    });
    if (clientId !== undefined) ownSends?.set(clientId, settled);
  }, [
    chatMessages,
    documentVisible,
    observedIds,
    ownSends,
    recheckAfterSend,
    recipientFirst,
    route,
    seenReceiptsEnabledAtSec,
    sendsSucceeded,
    recordSentSeenReceipt,
    selectedContact,
    sendSeenReceipt,
    sentUpToSecByPubkeyRef,
  ]);
};
