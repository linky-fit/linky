import { useAtomValue } from "@linky-fit/linkstr-react";
import { reportAppLog } from "../../inspector/appLog";
import { toContactTextFields as toF } from "../../lib/contactFields";
import { runWrite } from "../../lib/storeWrite";
import { dedupeContactsBusyAtom as BUSY } from "../../state/contacts/contactForm";
import { contactsAtom } from "../../state/contacts/readModel";
import * as Grp from "../../utils/contactGroups";
import { useRegistry } from "../helpers";
import { useMessagesCommands } from "../messages/useMessagesCommands";
import { usePushToast, useTranslation } from "../shell";
import { useContactsRepository } from "../useLinksync";

const KS = ["name", "npub", "lnAddress", "groupName"] as const;
const norm = (v?: string | null) => (v ?? "").trim().toLowerCase();
const runDedupe = async (
  reg: ReturnType<typeof useRegistry>,
  repo: ReturnType<typeof useContactsRepository>,
  msgs: ReturnType<typeof useMessagesCommands>,
  toast: ReturnType<typeof usePushToast>,
  t: ReturnType<typeof useTranslation>["t"],
) => {
  const list = reg.get(contactsAtom);
  const byNpub = new Map<string, (typeof list)[number][]>();
  for (const c of list) {
    const k = norm(c.npub);
    if (k) byNpub.set(k, [...(byNpub.get(k) ?? []), c]);
  }
  const dups = [...byNpub.values()].filter((g) => g.length > 1);
  if (!dups.length) return toast(t("dedupeContactsNone"));
  const sc = (c: (typeof list)[number]) => KS.filter((k) => norm(c[k])).length;
  let [removed, moved] = [0, 0];
  for (const g of dups) {
    const keep = g.reduce((b, c) => {
      const d = sc(c) - sc(b);
      const newer = Number(c.createdAt ?? 0) > Number(b.createdAt ?? 0);
      return d > 0 || (d === 0 && newer) ? c : b;
    });
    const ord = [keep, ...g];
    const p = (k: (typeof KS)[number]) =>
      ord.find((c) => norm(c[k]))?.[k] ?? null;
    const [name, npub, lnAddress, groupName] = KS.map(p);
    const gs = Grp.normalizeContactGroups(g.flatMap(Grp.getContactGroups));
    const groupNamesJson = gs.length ? Grp.serializeContactGroups(gs) : null;
    const merged = { name, npub, lnAddress, groupName };
    const dirty =
      KS.some((k) => (keep[k] ?? null) !== merged[k]) ||
      (keep.groupNamesJson ?? "") !== (groupNamesJson ?? "");
    if (dirty) {
      const f = toF({ name, npub, lnAddress, groupName, groupNamesJson });
      const r = await runWrite(repo.update(keep.id, f));
      if (!r.ok) throw new Error(r.error);
    }
    for (const c of g) {
      if (c.id === keep.id) continue;
      if (msgs) moved += await msgs.reassignContactMessages(c.id, keep.id);
      if ((await runWrite(repo.remove(c.id))).ok) removed += 1;
    }
  }
  const v: Record<string, number> = { groups: dups.length, removed, moved };
  const msg = t("dedupeContactsResult").replace(/\{(\w+)\}/g, (_, k: string) =>
    String(v[k] ?? ""),
  );
  toast(msg);
};
export const useDedupeContacts = () => {
  const [reg, repo, msgs] = [
    useRegistry(),
    useContactsRepository(),
    useMessagesCommands(),
  ];
  const [toast, { t }] = [usePushToast(), useTranslation()];
  const dedupeContacts = async () => {
    if (reg.get(BUSY)) return;
    reg.set(BUSY, true);
    try {
      await runDedupe(reg, repo, msgs, toast, t);
    } catch (error) {
      const summary = "Contact dedupe failed";
      reportAppLog({
        tag: "contacts.dedupeFailed",
        summary,
        payload: { error },
      });
      toast(t("dedupeContactsFailed"));
    } finally {
      reg.set(BUSY, false);
    }
  };
  return { dedupeContacts, dedupeContactsIsBusy: useAtomValue(BUSY) };
};
