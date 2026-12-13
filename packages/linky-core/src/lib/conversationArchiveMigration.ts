// Migration bridge; removal gate in linky-core/src/react/migrations/AGENTS.md
import type {
  ContactId,
  ContactRecord,
  ConversationRecord,
} from "@linky-fit/linksync";
export interface ArchiveCopy {
  readonly contactId: ContactId;
  readonly conversationId: ConversationRecord["id"];
  readonly archivedAtSec: number;
}
export const archivesToCopy = (
  contacts: ReadonlyArray<ContactRecord>,
  conversations: ReadonlyArray<ConversationRecord>,
): ReadonlyArray<ArchiveCopy> => {
  const byId = new Map(contacts.map((c) => [c.id, c]));
  return conversations.flatMap(({ archivedAtSec, contactId, id }) => {
    const c = contactId === null ? undefined : byId.get(contactId);
    return archivedAtSec !== null && c && c.archivedAtSec === null
      ? [{ contactId: c.id, conversationId: id, archivedAtSec }]
      : [];
  });
};
