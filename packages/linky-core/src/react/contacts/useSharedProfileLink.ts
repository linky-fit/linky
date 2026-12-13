import type { ContactId } from "@linky-fit/linksync";
import { Effect } from "effect";
import { useEffect, useRef } from "react";
import type { Translate } from "../../i18n/index";
import { reportAppLog } from "../../inspector/appLog";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { useLatest } from "../useLatest";
import type { useSaveNpubContact } from "./useSaveNpubContact";

export interface SharedProfileLinkSource {
  readonly readPending: () => string | null;
  readonly savePending: (npub: string) => void;
  readonly clearPending: () => void;
  readonly subscribe: (accept: (npub: string) => void) => () => void;
}
const norm = (s?: string | null) => normalizeNpubIdentifier(s ?? "");
export const useSharedProfileLink = (p: {
  accountHydrated: boolean;
  contacts: readonly { id: ContactId }[];
  contactsRepository: {
    all: Effect.Effect<readonly { id: ContactId; npub: string | null }[]>;
  };
  currentNpub: string | null;
  openChat: (id: ContactId) => void;
  openProfile: () => void;
  saveNpubContact: ReturnType<typeof useSaveNpubContact>;
  setChatDraftOf: (chatId: ContactId, draft: string) => void;
  source: SharedProfileLinkSource;
  t: Translate;
}) => {
  const openRef = useRef<ContactId | null>(null);
  const ref = useLatest(p);
  const openNpub = useLatest((npub: string) => {
    const x = ref.current;
    x.source.clearPending();
    if (npub === norm(x.currentNpub)) return x.openProfile();
    void Effect.runPromise(x.contactsRepository.all).then((stored) => {
      const hit = stored.find((c) => norm(c.npub) === npub);
      const saved = hit
        ? { contact: hit, created: false, restored: false, npub }
        : x.saveNpubContact(npub);
      if (!saved) return;
      const [id, created] = [saved.contact.id, saved.created];
      if (created) x.setChatDraftOf(id, x.t("sharedProfileGreeting"));
      const summary = created
        ? "Opened a shared profile link and saved the contact"
        : "Opened a shared profile link of an existing contact";
      const [links, payload] = [{ contact: id }, { npub: saved.npub, created }];
      reportAppLog({
        tag: "contacts.sharedProfileOpened",
        summary,
        links,
        payload,
      });
      if (ref.current.contacts.some((c) => c.id === id))
        ref.current.openChat(id);
      else openRef.current = id;
    });
  });
  useEffect(() => {
    const s = p.source;
    return s.subscribe((n) =>
      ref.current.accountHydrated ? openNpub.current(n) : s.savePending(n),
    );
  }, [openNpub, p.source, ref]);
  useEffect(() => {
    const pend = p.accountHydrated ? ref.current.source.readPending() : null;
    if (pend) openNpub.current(pend);
  }, [openNpub, p.accountHydrated, ref]);
  useEffect(() => {
    const id = openRef.current;
    if (id && p.contacts.some((c) => c.id === id)) {
      openRef.current = null;
      ref.current.openChat(id);
    }
  }, [p.contacts, ref]);
};
