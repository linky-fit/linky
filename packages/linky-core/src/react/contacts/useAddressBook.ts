import { parsePubkey } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useMemo, useState } from "react";
import { blockListAtom } from "../../state/contacts/blockList";
import { contactsAtom } from "../../state/contacts/readModel";
import { getContactGroups } from "../../utils/contactGroups";
import {
  createContactNameFormatter,
  isDeletedContact,
} from "../../utils/contactName";
import { formatShortNpub } from "../../utils/formatting";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { normalizeSearchText } from "../../utils/searchText";
import { useTranslation } from "../useTranslation";

export const useAddressBook = () => {
  const { lang, t } = useTranslation();
  const contacts = useAtomValue(contactsAtom);
  const blocked = useAtomValue(blockListAtom);
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<string | null>(null);

  const { entries, groups } = useMemo(() => {
    const excluded = new Set(blocked);
    const saved = contacts.filter((contact) => {
      if (isDeletedContact(contact)) return false;
      const npub = normalizeNpubIdentifier(contact.npub ?? "");
      const key = npub && parsePubkey(npub);
      return !key || !excluded.has(key);
    });
    const nameOf = createContactNameFormatter(saved);
    const collator = new Intl.Collator(lang, {
      numeric: true,
      sensitivity: "base",
    });
    const entries = saved
      .map((contact) => {
        const npub = normalizeNpubIdentifier(contact.npub ?? "");
        const lightning = contact.lnAddress?.trim();
        const short = npub && formatShortNpub(npub);
        const name = nameOf(contact);
        const title = name || lightning || short || t("contact");
        const groups = getContactGroups(contact);
        const address = name ? lightning || short : lightning && short;
        const initial = normalizeSearchText(name || lightning || "").match(
          /^\p{L}/u,
        )?.[0];
        return {
          id: contact.id,
          npub,
          title,
          groups,
          letter: initial?.toLocaleUpperCase(lang) ?? "#",
          description: [address, ...groups].filter(Boolean).join(" · "),
          search: normalizeSearchText(
            [title, npub, lightning, ...groups].join(" "),
          ),
        };
      })
      .sort(
        (a, b) =>
          Number(a.letter === "#") - Number(b.letter === "#") ||
          collator.compare(a.letter, b.letter) ||
          collator.compare(a.title, b.title),
      );
    return {
      entries,
      groups: [...new Set(entries.flatMap((e) => e.groups))].sort(
        collator.compare,
      ),
    };
  }, [contacts, blocked, lang, t]);

  const active = group && groups.includes(group) ? group : null;
  const rows = useMemo(() => {
    const words = normalizeSearchText(query).split(/\s+/);
    return entries
      .filter(
        (entry) =>
          (!active || entry.groups.includes(active)) &&
          words.every((word) => entry.search.includes(word)),
      )
      .map((entry, index, visible) => ({
        ...entry,
        heading:
          entry.letter === visible[index - 1]?.letter ? null : entry.letter,
      }));
  }, [entries, active, query]);

  return { rows, groups, group: active, setGroup, query, setQuery };
};
