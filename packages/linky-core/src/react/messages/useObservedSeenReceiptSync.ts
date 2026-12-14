import { decodeNpub, SeenReceiptDraft, UnixSeconds } from "@linky-fit/linkstr";
import { useAtomValue, useLinkstrCommands } from "@linky-fit/linkstr-react";
import { Exit } from "effect";
import React from "react";
import { currentPubkeyAtom } from "../../state/session/session";
import { directSeenPublication } from "../../lib/messagePublications";
import { useRecordPublications } from "./useMessagePublications";
import { makeSeenReceiptSender } from "../../lib/seenReceiptSender";
import type { SeenWindow } from "../../lib/observedReadState";
import type { SentSeenReceipts } from "../../lib/sentSeenReceipts";
import type {
  LocalNostrMessage,
  RouteWithOptionalId,
} from "../../types/appTypes";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";

interface UseObservedSeenReceiptSyncParams {
  chatMessages: readonly LocalNostrMessage[];
  documentVisible: boolean;
  /** Receipts-enabled baseline; null or 0 means the toggle is off. */
  seenReceiptsEnabledAtSec: number | null;
  route: RouteWithOptionalId;
  selectedContact: {
    id?: string | null;
    npub?: string | null | undefined;
  } | null;
  /** The rows on screen during this visit; only they count as seen. */
  observedIds: ReadonlySet<string>;
  /** The windows each peer got, kept across starts and seeded by the inbox from the echoes; nothing is sent without it. */
  sentReceipts: SentSeenReceipts | undefined;
}

const peerPubkeyOf = (npub: string | null | undefined) => {
  const normalized = normalizeNpubIdentifier(npub ?? "");
  return normalized ? decodeNpub(normalized) : null;
};

/**
 * Reports to the peer of the open chat how far its screen has shown their
 * messages while the app is in the foreground, through a sender per peer
 * that publishes each receipt recipient first, so its echo on any device
 * proves the peer's copy landed.
 */
export const useObservedSeenReceiptSync = ({
  chatMessages,
  documentVisible,
  seenReceiptsEnabledAtSec,
  route,
  selectedContact,
  observedIds,
  sentReceipts,
}: UseObservedSeenReceiptSyncParams): void => {
  const { sendLatestSeenReceipt } = useLinkstrCommands();
  const me = useAtomValue(currentPubkeyAtom);
  const record = useRecordPublications();
  const peerPubkey = peerPubkeyOf(selectedContact?.npub);

  const sender = React.useMemo(
    () =>
      peerPubkey === null || sentReceipts === undefined
        ? null
        : makeSeenReceiptSender({
            confirmed: () => sentReceipts.windowsOf(peerPubkey),
            record: (window) => sentReceipts.record(peerPubkey, window),
            send: (windowNow) => {
              let window: SeenWindow | null = null;
              return sendLatestSeenReceipt(() => {
                window = windowNow();
                return window === null
                  ? null
                  : new SeenReceiptDraft({
                      to: peerPubkey,
                      sinceSec: UnixSeconds.make(window.sinceSec),
                      seenUpToSec: UnixSeconds.make(window.seenUpToSec),
                      recipientFirst: true,
                    });
              }).then(
                (exit) => {
                  if (!Exit.isSuccess(exit) || exit.value === null)
                    return false;
                  if (me && window)
                    record(
                      directSeenPublication(me, peerPubkey, window, exit.value),
                    );
                  return true;
                },
                () => false,
              );
            },
            schedule: (retry, delayMs) => {
              const timer = setTimeout(retry, delayMs);
              return () => clearTimeout(timer);
            },
          }),
    [me, peerPubkey, record, sendLatestSeenReceipt, sentReceipts],
  );

  const contactId = (selectedContact?.id ?? "").trim();
  const sinceSec = Math.floor(seenReceiptsEnabledAtSec ?? 0);
  const watched =
    documentVisible &&
    route.kind === "chat" &&
    contactId !== "" &&
    contactId === (route.id ?? "").trim() &&
    sinceSec > 0;

  React.useEffect(() => {
    sender?.update(
      watched ? { messages: chatMessages, observedIds, sinceSec } : null,
    );
  }, [chatMessages, observedIds, sender, sinceSec, watched]);
  React.useEffect(() => () => sender?.update(null), [sender]);
};
