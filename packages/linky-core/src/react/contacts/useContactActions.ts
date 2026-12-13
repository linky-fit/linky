import { decodeNpub, type Pubkey } from "@linky-fit/linkstr";
import { useAtomSuspense } from "@linky-fit/linkstr-react";
import type { ContactId } from "@linky-fit/linksync";
import { reportAppLog } from "../../inspector/appLog";
import { blockPubkey, unblockPubkey } from "../../lib/blockList";
import * as Id from "../../lib/contactIdentity";
import * as Chat from "../../state/contacts/chatContacts";
import { contactsCommandsAtom } from "../../state/contacts/commands";
import * as CF from "../../state/contacts/contactForm";
import { syncMuteListAtom } from "../../state/contacts/muteList";
import { profileCacheAtom } from "../../state/contacts/profiles";
import { contactsAtom } from "../../state/contacts/readModel";
import { platformAtom } from "../../state/platform";
import * as Session from "../../state/session/session";
import * as Pay from "../../state/wallet/contactPay";
import { isDeletedContact } from "../../utils/contactName";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { useRegistry, useSetNavIntent } from "../helpers";
import { useMessageWrites } from "../messages/useMessageWrites";
import { useMessagesCommands } from "../messages/useMessagesCommands";
import * as Shell from "../shell";
import * as Sync from "../useLinksync";
import type { ContactsNavigate as Nav } from "./contactsDestination";
import type { ContactSearchCandidate } from "./useContactCandidates";
import { useContacts, type ChatSelectedContact } from "./useDisplayContacts";
import { useSaveNpubContact } from "./useSaveNpubContact";

const FORM = CF.contactFormAtom;
const norm = (s?: string | null) => normalizeNpubIdentifier(s ?? "");
const pkOf = (npub?: string | null): Pubkey | null => {
  const n = norm(npub);
  return n ? decodeNpub(n) : null;
};
const clearForm = (
  r: ReturnType<typeof useRegistry>,
  form = CF.makeEmptyContactForm(),
) => r.update(FORM, (d) => ({ ...d, form, editingId: null, initial: null }));
const useUi = () => ({
  r: useRegistry(),
  t: Shell.useTranslation().t,
  st: Shell.useSetStatus(),
});
export const useOpenContactPay = (nav: Nav) => {
  const r = useRegistry();
  const setBack = useSetNavIntent("contactPayBackToChat");
  return (id: string, fromChat = false, intent: "pay" | "request" = "pay") => {
    const c = r.get(contactsAtom).find((x) => x.id.trim() === id);
    if (!c) return;
    setBack(fromChat ? c.id : null);
    r.set(Pay.contactPaymentIntentAtom, intent);
    nav({ kind: "contactPay", id: c.id });
  };
};
export const useSetPubkeyBlocked = () => {
  const r = useRegistry();
  return (pk: Pubkey, on: boolean) => {
    (on ? blockPubkey : unblockPubkey)(r.get(platformAtom).kv, pk);
    const tag = on ? "blockList.blocked" : "blockList.unblocked";
    const summary = on ? "Blocked a pubkey" : "Unblocked a pubkey";
    const [links, payload] = [{ pubkey: [pk] }, { pubkey: pk }];
    reportAppLog({ tag, summary, links, payload });
    if (r.get(Session.currentNsecAtom)) void r.get(syncMuteListAtom)();
  };
};
const useModeration = (nav: Nav) => {
  const { r, t, st } = useUi();
  const toast = Shell.usePushToast();
  const cmds = useAtomSuspense(contactsCommandsAtom).value;
  const blk = useSetPubkeyBlocked();
  const err = (e: string) => st(`${t("errorPrefix")}: ${e}`);
  const leave = () => (clearForm(r), nav({ kind: "contacts" }));
  const restore = (id: ContactId, k: "contactUnblocked" | "contactRestored") =>
    void cmds
      .restoreContact(id)
      .then((res) => (res.ok ? st(t(k)) : err(res.error)));
  const block = async (id: ContactId, pk: Pubkey) => {
    const row = r.get(contactsAtom).find((x) => x.id === id);
    const del = row !== undefined && !isDeletedContact(row);
    if (del) {
      const res = await cmds.deleteContact(id);
      if (!res.ok) return err(res.error);
    }
    blk(pk, true);
    leave();
    const onClick = () => {
      blk(pk, false);
      if (del) restore(id, "contactUnblocked");
      else st(t("contactUnblocked"));
    };
    toast(t("contactBlocked"), { actions: [{ label: t("undo"), onClick }] });
  };
  const remove = async (id: ContactId) => {
    const pk = pkOf(r.get(contactsAtom).find((x) => x.id === id)?.npub);
    const res = await cmds.deleteContact(id);
    if (!res.ok) return err(res.error);
    leave();
    const undo = {
      label: t("undo"),
      onClick: () => restore(id, "contactRestored"),
    };
    const actions = pk
      ? [undo, { label: t("blockContact"), onClick: () => void block(id, pk) }]
      : [undo];
    toast(t("contactDeleted"), { actions });
  };
  return { block, remove };
};
export const useBlockEditedContact = (id: ContactId | null, nav: Nav) => {
  const c = useContacts().find((x) => x.id === id);
  const { block } = useModeration(nav);
  const pk = pkOf(c?.npub);
  return id && c && pk ? () => void block(id, pk) : null;
};
export const useDeleteContact = (nav: Nav) => useModeration(nav).remove;
export const useOpenNewContactPage = (nav: Nav) => {
  const r = useRegistry();
  return () => {
    r.set(Pay.payAmountAtom, "");
    r.set(CF.contactNewStepAtom, "search");
    const p = r.get(CF.contactNewPrefillAtom);
    r.set(CF.contactNewPrefillAtom, null);
    if (p)
      clearForm(r, {
        name: p.suggestedName ?? "",
        npub: p.npub ?? "",
        lnAddress: p.lnAddress,
        groups: [],
      });
    else clearForm(r);
    nav({ kind: "contactNew" });
  };
};
export const useOpenContactDetail = (nav: Nav) => {
  const r = useRegistry();
  const setBack = useSetNavIntent("contactPayBackToChat");
  return (c: {
    readonly id?: string | null;
    readonly isUnknownContact?: boolean;
  }) => {
    const id = (c.id ?? "").trim();
    if (!id) return;
    setBack(null);
    if (c.isUnknownContact) return nav({ kind: "chat", id });
    const k = r.get(contactsAtom).find((x) => x.id.trim() === id);
    if (!k) return nav({ kind: "contacts" });
    if ((k.npub ?? "").trim()) return nav({ kind: "chat", id: k.id });
    if ((k.lnAddress ?? "").trim()) {
      r.set(Pay.contactPaymentIntentAtom, "pay");
      return nav({ kind: "contactPay", id: k.id });
    }
    nav({ kind: "contact", id: k.id });
  };
};
export const useOpenContactCandidate = (nav: Nav) => {
  const r = useRegistry();
  const open = useOpenContactDetail(nav);
  return (c: ContactSearchCandidate) => {
    if (c.isSelf) return nav({ kind: "profile" });
    if (c.existingContactId) return open({ id: c.existingContactId });
    const id = Id.buildUnknownContactId(decodeNpub(c.npub));
    if (!id) return;
    if (c.name)
      r.update(Chat.unknownNamesAtom, (m) => ({ ...m, [c.npub]: c.name }));
    if (c.pictureUrl)
      r.update(profileCacheAtom, (m) => ({
        ...m,
        pictureByNpub: { ...m.pictureByNpub, [c.npub]: c.pictureUrl },
      }));
    nav({ kind: "chat", id });
  };
};
export const useUnknownSenderActions = (
  sel: ChatSelectedContact | null,
  nav: Nav,
) => {
  const { r, t, st } = useUi();
  const save = useSaveNpubContact();
  const msgs = useMessagesCommands();
  const blk = useSetPubkeyBlocked();
  const conversations = Sync.useConversationsRepository();
  const unknownSenders = Sync.useUnknownSendersRepository();
  const rm = useMessageWrites({
    conversations,
    unknownSenders,
  }).removeLocalNostrMessagesByContactId;
  return {
    addUnknownContactFromChat: async () => {
      if (!sel?.isUnknownContact) return;
      const [id, npub] = [sel.id.trim(), norm(sel.npub)];
      if (!id || !npub) return st(t("chatUnknownContactAddFailed"));
      const saved = save(npub);
      if (!saved) return;
      if (saved.created) {
        const pend = { sourceContactId: id, targetNpub: npub };
        return r.set(Chat.pendingUnknownContactAddAtom, pend);
      }
      void msgs?.reassignContactMessages(id, saved.contact.id);
      st(t("contactSaved"));
      nav({ kind: "chat", id: saved.contact.id });
    },
    blockUnknownContactFromChat: async () => {
      if (!sel?.isUnknownContact) return;
      const id = sel.id.trim();
      const pk = Id.normalizePubkeyHex(sel.unknownPubkeyHex) ?? pkOf(sel.npub);
      if (!id || !pk) return;
      blk(pk, true);
      rm(id);
      st(t("chatUnknownContactBlocked"));
      nav({ kind: "contacts" });
    },
  };
};
export const useOpenNpubMessageContact = (nav: Nav) => {
  const { r, t, st } = useUi();
  const save = useSaveNpubContact();
  const openSaved = useSetNavIntent("openSavedContactNpub");
  return (raw: string) => {
    const npub = norm(raw);
    if (!npub) return;
    const hit = r
      .get(contactsAtom)
      .find((c) => !isDeletedContact(c) && norm(c.npub) === npub);
    if (hit?.id) return nav({ kind: "contact", id: hit.id });
    if (npub === norm(r.get(Session.currentNpubAtom)))
      return nav({ kind: "profile" });
    const saved = save(npub);
    if (!saved) return;
    openSaved(saved.npub);
    st(t("contactSaved"));
  };
};
