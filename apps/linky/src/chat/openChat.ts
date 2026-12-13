import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { mergeBankPaymentOffersIntoChatMessages } from "@linky-fit/linky-core/lib/bankPaymentOfferRows";
import { useChatReadCursorSync } from "@linky-fit/linky-core/react/messages/useChatReadCursorSync";
import { useObservedSeenReceiptSync } from "@linky-fit/linky-core/react/messages/useObservedSeenReceiptSync";
import { bankPaymentOfferMessagesAtom } from "@linky-fit/linky-core/state/messages/bankOffers";
import { chatMessagesAtom } from "@linky-fit/linky-core/state/messages/readModel";
import { useIsFocused } from "expo-router";
import { Atom } from "effect/reactivity";
import { useCallback, useEffect, useRef } from "react";
import { useAppActive } from "../shell/useAppActive";

interface OpenChat {
  readonly id: string;
  /** The ids of the rows on screen since the chat last came into focus in the foreground. */
  readonly observedIds: ReadonlySet<string>;
}

/** The conversation whose screen is focused; null when none is. */
const openChatAtom = Atom.keepAlive(Atom.make<OpenChat | null>(null));

// A derived atom announces only a changed id, so scrolling, which adds observed rows, re-renders no reader of the id.
const openChatIdAtom = Atom.readable(
  (get): string | null => get(openChatAtom)?.id ?? null,
);

const NOTHING_OBSERVED: ReadonlySet<string> = new Set();

export const useOpenChatId = (): string | null => useAtomValue(openChatIdAtom);

/** The screen and its read cursor share the same rows, including proxy offers. */
export const displayedChatMessagesAtom = Atom.family((id: string | null) =>
  Atom.readable((get) => {
    const messages = get(chatMessagesAtom(id));
    if (id === null) return messages;
    const offers = get(bankPaymentOfferMessagesAtom).filter(
      (message) => message.contactId === id,
    );
    return offers.length === 0
      ? messages
      : mergeBankPaymentOffersIntoChatMessages(messages, offers);
  }),
);

/**
 * Marks `chatId` as the conversation on screen while its screen is focused,
 * and collects the rows on screen while it is focused in the foreground,
 * starting over each time it comes back to both. Returns the list's
 * `onViewableKeysChange`.
 */
export const useObserveOpenChat = (
  chatId: string,
): ((keys: ReadonlyArray<string>) => void) => {
  const focused = useIsFocused();
  const active = useAppActive();
  const setOpenChat = useAtomSet(openChatAtom);
  const onScreen = useRef<ReadonlyArray<string>>([]);
  useEffect(() => {
    if (!focused) return;
    setOpenChat({
      id: chatId,
      observedIds: active ? new Set(onScreen.current) : NOTHING_OBSERVED,
    });
  }, [active, chatId, focused, setOpenChat]);
  useEffect(() => {
    if (!focused) return;
    return () =>
      setOpenChat((current) => (current?.id === chatId ? null : current));
  }, [chatId, focused, setOpenChat]);
  return useCallback(
    (keys) => {
      onScreen.current = keys;
      if (!focused || !active) return;
      setOpenChat((current) =>
        current?.id !== chatId ||
        keys.every((key) => current.observedIds.has(key))
          ? current
          : {
              id: chatId,
              observedIds: new Set([...current.observedIds, ...keys]),
            },
      );
    },
    [active, chatId, focused, setOpenChat],
  );
};

type ReadCursorParams = Parameters<typeof useChatReadCursorSync>[0];
type SeenReceiptParams = Parameters<typeof useObservedSeenReceiptSync>[0];

/**
 * Advances the focused conversation's read cursor and reports to the peer
 * what its screen has shown, both recomputed from the rows observed so far.
 */
export const useOpenChatReadSync = (
  params: Omit<ReadCursorParams & SeenReceiptParams, "observedIds">,
): void => {
  const chat = useAtomValue(openChatAtom);
  const observedIds = chat?.observedIds ?? NOTHING_OBSERVED;
  const displayed = useAtomValue(displayedChatMessagesAtom(chat?.id ?? null));
  useChatReadCursorSync({ ...params, chatMessages: displayed, observedIds });
  useObservedSeenReceiptSync({ ...params, observedIds });
};
