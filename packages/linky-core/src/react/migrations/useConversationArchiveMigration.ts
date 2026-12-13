// Migration bridge; removal gate in linky-core/src/react/migrations/AGENTS.md
import type * as ls from "@linky-fit/linksync";
import { Effect } from "effect";
import { useEffect, useRef } from "react";
import { archivesToCopy } from "../../lib/conversationArchiveMigration";
import { runWrite } from "../../lib/storeWrite";
import { emitInspector } from "../helpers";
import { useLatest } from "../useLatest";

const keyOf = (c: { contactId: string; archivedAtSec: number }) =>
  `${c.contactId}:${c.archivedAtSec}`;
export const useConversationArchiveMigration = (p: {
  readonly contactRows: readonly ls.ContactRecord[];
  readonly contactsRepository: Pick<ls.ContactsRepository, "archive">;
  readonly conversationRows: readonly ls.ConversationRecord[];
  readonly hydrated: boolean;
}) => {
  const repo = useLatest(p.contactsRepository);
  // Rows read back after the write can lag behind it; avoid repeating the copy.
  const copied = useRef(new Set<string>());
  useEffect(() => {
    if (!p.hydrated) return;
    const copies = archivesToCopy(p.contactRows, p.conversationRows).filter(
      (c) => !copied.current.has(keyOf(c)),
    );
    if (!copies.length) return;
    copies.forEach((c) => copied.current.add(keyOf(c)));
    const fx = Effect.forEach(
      copies,
      (c) => repo.current.archive(c.contactId, c.archivedAtSec),
      { discard: true },
    );
    void runWrite(fx).then((out) => {
      if (!out.ok)
        return copies.forEach((c) => copied.current.delete(keyOf(c)));
      emitInspector({
        channel: "evolu.migration",
        tag: "ArchiveCopiedToContact",
        summary: `Copied ${copies.length} conversation archives onto their contacts`,
        links: {
          contact: copies.map((c) => c.contactId),
          conversation: copies.map((c) => c.conversationId),
        },
        payload: { copies },
      });
    });
  }, [p.contactRows, p.conversationRows, p.hydrated, repo]);
};
