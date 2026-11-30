import { decodeNpub, SeenReceiptDraft, UnixSeconds } from "@linky-fit/linkstr";
import { useLinkstrCommands } from "@linky-fit/linkstr-react";
import { Exit } from "effect";
import React from "react";
import { makeSeenReceiptSender } from "../../lib/seenReceiptSender";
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
  const peerPubkey = peerPubkeyOf(selectedContact?.npub);

  const sender = React.useMemo(
    () =>
      peerPubkey === null || sentReceipts === undefined
        ? null
        : makeSeenReceiptSender({
            confirmed: () => sentReceipts.windowsOf(peerPubkey),
            record: (window) => sentReceipts.record(peerPubkey, window),
            send: (windowNow) =>
              sendLatestSeenReceipt(() => {
                const window = windowNow();
                return window === null
                  ? null
                  : new SeenReceiptDraft({
                      to: peerPubkey,
                      sinceSec: UnixSeconds.make(window.sinceSec),
                      seenUpToSec: UnixSeconds.make(window.seenUpToSec),
                      recipientFirst: true,
                    });
              }).then(
                (exit) => Exit.isSuccess(exit) && exit.value !== null,
                () => false,
              ),
            schedule: (retry, delayMs) => {
              const timer = setTimeout(retry, delayMs);
              return () => clearTimeout(timer);
            },
          }),
    [peerPubkey, sendLatestSeenReceipt, sentReceipts],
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
