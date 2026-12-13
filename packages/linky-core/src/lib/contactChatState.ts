import {
  directConversationIdFor,
  type ContactRecord,
  type ConversationRecord,
} from "@linky-fit/linksync";
export type ContactWithChatState = ContactRecord & {
  chatLastSeenAtSec: number | null;
  chatPeerSeenSinceSec: number | null;
  chatPeerSeenAtSec: number | null;
};
export const joinContactChatState = (
  contacts: ReadonlyArray<ContactRecord>,
  conversations: ReadonlyArray<ConversationRecord>,
): ContactWithChatState[] => {
  const byId = new Map(conversations.map((c) => [c.id, c]));
  return contacts.map((c) => {
    const conv = byId.get(directConversationIdFor(c.id));
    return {
      ...c,
      chatLastSeenAtSec: conv?.lastSeenAtSec ?? null,
      chatPeerSeenSinceSec: conv?.peerSeenSinceSec ?? null,
      chatPeerSeenAtSec: conv?.peerSeenAtSec ?? null,
    };
  });
};
