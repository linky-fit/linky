import { decodeNpub } from "@linky-fit/linkstr";
import {
  createId,
  directConversationIdFor,
  type ContactId,
} from "@linky-fit/linksync";
import { Effect } from "effect";
import { Atom } from "effect/reactivity";
import { buildUnknownContactId } from "../../lib/contactIdentity";
import { deriveDefaultProfile } from "../../lib/derivedProfile";
import { runWrite } from "../../lib/storeWrite";
import type { ContactRowLike } from "../../types/appTypes";
import { isDeletedContact } from "../../utils/contactName";
import { formatShortNpub } from "../../utils/formatting";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { messagesCommandsAtom } from "../messages/commands";
import { logApp, mapAsync2, mapAsync3 } from "../platform";
import {
  contactsRepositoryAtom,
  conversationsRepositoryAtom,
} from "../session/store";
import { displayPrefsAtom } from "../shell/displayPrefs";
import { unknownNamesAtom } from "./chatContacts";
import { contactsAtom } from "./readModel";
export const contactsCommandsAtom = mapAsync3(
  contactsRepositoryAtom,
  conversationsRepositoryAtom,
  messagesCommandsAtom,
  (contacts, convs, msgs) => ({
    deleteContact: async (id: ContactId) => {
      const deletedAtSec = Math.ceil(Date.now() / 1e3);
      const out = await runWrite(
        Effect.andThen(
          contacts.archive(id, deletedAtSec),
          Effect.flatMap(convs.ensureDirect(id), (chat) =>
            convs.markSeen(chat.id, deletedAtSec),
          ),
        ),
      );
      if (out.ok)
        logApp(
          "contacts.deleted",
          "Deleted a contact",
          { deletedAtSec },
          { contact: id, conversation: directConversationIdFor(id) },
        );
      return out;
    },
    restoreContact: async (id: ContactId) => {
      const out = await runWrite(contacts.unarchive(id));
      if (!out.ok) return out;
      logApp(
        "contacts.restored",
        "Restored a deleted contact",
        { contactId: id },
        { contact: id, conversation: directConversationIdFor(id) },
      );
      const unkId = await Effect.runPromise(
        contacts.byId(id).pipe(
          Effect.map((c) => {
            const npub = normalizeNpubIdentifier(c?.npub ?? "");
            return npub ? buildUnknownContactId(decodeNpub(npub)) : null;
          }),
          Effect.catchCause((c) =>
            Effect.sync(
              () => (
                console.warn(
                  "[linky][contacts] restored contact read failed",
                  c,
                ),
                null
              ),
            ),
          ),
        ),
      );
      if (unkId) void msgs.reassignContactMessages(unkId, id);
      return out;
    },
  }),
);
export interface SavedNpubContact {
  readonly contact: ContactRowLike & { readonly id: ContactId };
  readonly created: boolean;
  readonly restored: boolean;
  readonly npub: string;
}
export const saveNpubContactAtom = Atom.keepAlive(
  mapAsync2(contactsRepositoryAtom, contactsCommandsAtom, (repo, cmds, get) => {
    const pending = new Map<string, SavedNpubContact>();
    get.subscribe(contactsAtom, (cs) => {
      for (const c of cs) {
        const npub = normalizeNpubIdentifier(c.npub ?? "");
        if (npub) pending.delete(npub);
      }
    });
    return (
      rawNpub: string,
      onWriteFailed: (error: string) => void,
    ): SavedNpubContact | null => {
      const npub = normalizeNpubIdentifier(rawNpub);
      if (!npub) return null;
      const existing = get.registry
        .get(contactsAtom)
        .find((c) => normalizeNpubIdentifier(c.npub ?? "") === npub);
      if (existing) {
        const restored = isDeletedContact(existing);
        if (restored) void cmds.restoreContact(existing.id);
        return { contact: existing, created: false, restored, npub };
      }
      const hit = pending.get(npub);
      if (hit) return { ...hit, created: false, restored: false };
      const name =
        get.registry.get(unknownNamesAtom)[npub] ??
        deriveDefaultProfile(npub, get.registry.get(displayPrefsAtom).lang)
          .name;
      const row = {
        id: createId<"Contact">(),
        name: (name ?? "").trim() || formatShortNpub(npub),
        npub,
      };
      const saved: SavedNpubContact = {
        contact: row,
        created: true,
        restored: false,
        npub,
      };
      pending.set(npub, saved);
      void runWrite(repo.insert(row)).then((o) => {
        if (!o.ok) {
          pending.delete(npub);
          onWriteFailed(o.error);
        }
      });
      logApp(
        "contacts.npubSaved",
        "Saved a Nostr contact",
        { npub },
        { contact: row.id },
      );
      return saved;
    };
  }),
);
