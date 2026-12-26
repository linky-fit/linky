import {
  decodePaymentRequestPayload,
  type PaymentRequestId,
} from "@linky-fit/linkshu/payment-request";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { decodeBankPaymentOffer } from "@linky-fit/proxy-payment";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
import {
  cashuAutoAcceptKey,
  markCashuAutoAcceptResolved,
  readResolvedCashuAutoAcceptKeys,
} from "../../lib/autoAcceptedCashuMessages";
import { requestIdFulfilledBy } from "../../lib/paymentRequestStatus";
import { parsePrivateImageMessage } from "../../lib/privateImageMessage";
import { messagesByContactAtom } from "../../state/messages/readModel";
import type { LocalNostrMessage } from "../../types/appTypes";
import type { SaveCashuFromTextOptions } from "../wallet/useSaveCashuFromText";

interface UseCashuMessageAutoAcceptParams {
  /** Keyed by `cashuAutoAcceptKey`. */
  autoAcceptedChatMessageIdsRef: React.MutableRefObject<Set<string>>;
  cashuIsBusy: boolean;
  cashuTokensHydratedRef: React.MutableRefObject<boolean>;
  /** Whether a conversation is open; its messages are scanned newest first. */
  chatOpen: boolean;
  chatMessages: readonly LocalNostrMessage[];
  getCashuTokenMessageInfo: (text: string) => {
    isHiddenTestMint: boolean;
    isValid: boolean;
    tokenRaw: string;
  } | null;
  isCashuTokenKnownAny: (tokenRaw: string) => boolean;
  isCashuTokenStored: (tokenRaw: string) => boolean;
  /** Device storage holding the messages whose token was resolved. */
  kv: KeyValueStorage;
  /** Holds until the account is hydrated, so synced wallet history is already here. */
  nostrBootstrapReady: boolean;
  nostrMessagesRecent: readonly LocalNostrMessage[];
  saveCashuFromText: (
    text: string,
    options?: SaveCashuFromTextOptions,
  ) => Promise<void>;
}

const reportPaymentRequestLink = (
  message: LocalNostrMessage,
  requestId: PaymentRequestId,
  linked: boolean,
): void =>
  reportAppLog({
    tag: linked
      ? "paymentRequest.paymentLinked"
      : "paymentRequest.paymentUnlinked",
    summary: linked
      ? "Linked an incoming payment to the user's payment request"
      : "An incoming payment names a request id the user did not send in this conversation",
    links: {
      paymentRequest: requestId,
      ...(message.rumorId ? { rumor: message.rumorId } : {}),
      contact: message.contactId,
    },
    payload: null,
  });

// An edit gives a message a new object, so each content is read for a token once.
const messagesWithoutToken = new WeakSet<LocalNostrMessage>();

/** Receives into the wallet the cashu tokens peers send in messages, one at a time. */
export const useCashuMessageAutoAccept = ({
  autoAcceptedChatMessageIdsRef,
  cashuIsBusy,
  cashuTokensHydratedRef,
  chatOpen,
  chatMessages,
  getCashuTokenMessageInfo,
  isCashuTokenKnownAny,
  isCashuTokenStored,
  kv,
  nostrBootstrapReady,
  nostrMessagesRecent,
  saveCashuFromText,
}: UseCashuMessageAutoAcceptParams) => {
  const { messagesByContactId } = useAtomValue(messagesByContactAtom);

  const autoAcceptCashuTokenFromMessages = React.useCallback(
    (messages: readonly LocalNostrMessage[], newestFirst: boolean): void => {
      const candidates = newestFirst ? [...messages].reverse() : messages;
      // Read the persisted set at most once per scan, and only if a message actually carries a token.
      let resolvedKeys: ReadonlySet<string> | null = null;

      for (const message of candidates) {
        if (message.direction !== "in" || messagesWithoutToken.has(message))
          continue;
        const key = cashuAutoAcceptKey(message);
        if (!key) continue;
        if (autoAcceptedChatMessageIdsRef.current.has(key)) continue;

        const content = message.content;
        if (decodeBankPaymentOffer(content)) continue;
        if (parsePrivateImageMessage(content)) continue;

        const info = getCashuTokenMessageInfo(content);
        if (!info) {
          messagesWithoutToken.add(message);
          continue;
        }
        // Not marked attempted: allowing test mints later accepts it.
        if (info.isHiddenTestMint) continue;

        resolvedKeys ??= readResolvedCashuAutoAcceptKeys(kv);
        const rowId = message.id.trim();
        if (resolvedKeys.has(key) || (rowId !== "" && resolvedKeys.has(rowId)))
          continue;

        autoAcceptedChatMessageIdsRef.current.add(key);
        if (!info.isValid) continue;
        if (isCashuTokenKnownAny(info.tokenRaw)) continue;
        if (isCashuTokenStored(info.tokenRaw)) continue;

        const contactId = message.contactId.trim();
        const requestId =
          decodePaymentRequestPayload(content)?.requestId ?? null;
        if (requestId) {
          const conversation = messagesByContactId.get(contactId) ?? [];
          reportPaymentRequestLink(
            message,
            requestId,
            requestIdFulfilledBy(message, conversation) !== null,
          );
        }
        void saveCashuFromText(info.tokenRaw, {
          automatic: true,
          onResolved: (resolution) => {
            if (resolution === "terminal")
              markCashuAutoAcceptResolved(kv, message);
          },
        });
        return;
      }
    },
    [
      autoAcceptedChatMessageIdsRef,
      getCashuTokenMessageInfo,
      isCashuTokenKnownAny,
      isCashuTokenStored,
      kv,
      messagesByContactId,
      saveCashuFromText,
    ],
  );

  React.useEffect(() => {
    // Auto-accept Cashu tokens received from others into the wallet.
    if (!chatOpen) return;
    if (cashuIsBusy) return;
    if (!cashuTokensHydratedRef.current || !nostrBootstrapReady) return;
    autoAcceptCashuTokenFromMessages(chatMessages, true);
  }, [
    autoAcceptCashuTokenFromMessages,
    cashuIsBusy,
    chatMessages,
    nostrBootstrapReady,
    chatOpen,
    cashuTokensHydratedRef,
  ]);

  React.useEffect(() => {
    // Auto-accept Cashu tokens from incoming messages even when chat isn't open.
    if (cashuIsBusy) return;
    if (!cashuTokensHydratedRef.current || !nostrBootstrapReady) return;
    autoAcceptCashuTokenFromMessages(nostrMessagesRecent, false);
  }, [
    autoAcceptCashuTokenFromMessages,
    cashuIsBusy,
    nostrBootstrapReady,
    nostrMessagesRecent,
    cashuTokensHydratedRef,
  ]);
};
