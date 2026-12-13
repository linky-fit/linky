import { useAtom, useAtomValue as useV } from "@linky-fit/linkstr-react";
import { useEffect, useMemo } from "react";
import * as Status from "../../lib/nostrStatus";
import { recentlyAddedContactIdAtom } from "../../state/contacts/contactForm";
import * as List from "../../state/contacts/contactsList";
import { lastVisibleMessageByContactIdAtom } from "../../state/contacts/displayContacts";
import { contactGroupsAtom } from "../../state/contacts/readModel";
import { NO_GROUP_FILTER as NO_G } from "../../utils/constants";
import { getContactGroups } from "../../utils/contactGroups";
import { isDeletedContact as isDel } from "../../utils/contactName";
import { useTranslation } from "../shell";
import * as DC from "./useDisplayContacts";

const parseS = Status.parseStatusFilterValue;
export const useContactsListView = (onContactsTab: boolean) => {
  const { lang, t } = useTranslation();
  const [g, setG] = useAtom(List.activeContactGroupAtom);
  const search = useV(List.contactsSearchAtom);
  const unread = useV(List.unreadByContactIdAtom);
  const { displayContacts: cs } = DC.useDisplayContacts();
  const curOf = DC.useProxyPaymentCurrenciesOf();
  const grps = useV(contactGroupsAtom);
  const lastMsg = useV(lastVisibleMessageByContactIdAtom);
  const pinId = useV(recentlyAddedContactIdAtom) ?? "";
  const { items, sCnt, sCurs } = useMemo(() => {
    const sCnt = new Map<string, number>();
    const items = cs.map((c) => {
      const gs = getContactGroups(c);
      const npub = DC.normNpub(c.npub);
      const curs: readonly string[] = npub ? curOf(npub) : [];
      if (!isDel(c)) for (const x of curs) sCnt.set(x, (sCnt.get(x) ?? 0) + 1);
      const raw = [
        c.name,
        c.npub,
        c.lnAddress,
        c.unknownPubkeyHex,
        ...gs,
        ...curs,
      ];
      const hay = raw.filter(Boolean).join(" ").toLowerCase();
      return { contact: c, idKey: (c.id ?? "").trim(), gs, curs, hay };
    });
    const sCurs = [...sCnt.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([c]) => c);
    return { items, sCnt, sCurs };
  }, [cs, curOf]);
  useEffect(() => {
    if (!g || g === NO_G) return;
    const ok = Status.isStatusFilterValue(g)
      ? sCurs.includes(parseS(g) ?? "")
      : grps.groupNames.includes(g);
    if (!ok) setG(null);
  }, [g, grps.groupNames, sCurs, setG]);
  const contactFilterOptions = useMemo(() => {
    const { groupCounts: gc, groupNames: gn, ungroupedCount: ug } = grps;
    const bS = Status.buildStatusFilterValue;
    const opts = [
      ...(ug > 0 ? [{ count: ug, label: t("noGroup"), value: NO_G }] : []),
      ...gn.map((n) => ({ count: gc.get(n) ?? 0, label: n, value: n })),
      ...sCurs.map((c) => ({
        count: sCnt.get(c) ?? 0,
        label: c,
        value: bS(c),
      })),
    ];
    return opts.sort(
      (a, b) =>
        +(a.value === NO_G) - +(b.value === NO_G) ||
        b.count - a.count ||
        a.label.localeCompare(b.label),
    );
  }, [grps, sCnt, sCurs, t]);
  const visibleContacts = useMemo(() => {
    const col = new Intl.Collator(lang, DC.SORT_COLLATOR);
    const parts = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const sCur = g ? parseS(g) : null;
    const [pinned, conversations, others]: DC.DisplayContact[][] = [[], [], []];
    for (const it of items) {
      if (isDel(it.contact)) continue;
      const inG =
        !g ||
        (g === NO_G
          ? !it.gs.length
          : (sCur ? it.curs : it.gs).includes(sCur ?? g));
      if (!inG || (parts.length && !parts.every((p) => it.hay.includes(p))))
        continue;
      if (pinId && it.idKey === pinId) pinned.push(it.contact);
      else if (it.idKey && lastMsg.has(it.idKey))
        conversations.push(it.contact);
      else others.push(it.contact);
    }
    const sort =
      (tOf: (c: DC.DisplayContact) => number) =>
      (a: DC.DisplayContact, b: DC.DisplayContact) =>
        (unread.get(b.id ?? "") ?? 0) - (unread.get(a.id ?? "") ?? 0) ||
        tOf(b) - tOf(a) ||
        col.compare(a.name ?? "", b.name ?? "");
    const msgAt = (c: DC.DisplayContact) =>
      (lastMsg.get(c.id ?? "")?.createdAtSec ?? 0) || 0;
    conversations.sort(sort(msgAt));
    others.sort(sort((c) => (c.createdAt ? Date.parse(c.createdAt) : 0)));
    return { conversations, others, pinned };
  }, [g, items, lang, lastMsg, pinId, search, unread]);
  const showGroupFilter =
    onContactsTab &&
    (grps.groupNames.length + sCurs.length > 0 || grps.ungroupedCount > 0);
  return { contactFilterOptions, showGroupFilter, visibleContacts };
};
