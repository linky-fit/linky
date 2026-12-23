import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import {
  buildStatusFilterValue,
  isStatusFilterValue,
  parseStatusFilterValue,
} from "../../lib/nostrStatus";
import { NO_GROUP_FILTER } from "../../utils/constants";
import { getContactGroups } from "../../utils/contactGroups";
import { isDeletedContact } from "../../utils/contactName";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { normalizeSearchText } from "../../utils/searchText";
import {
  activeContactGroupAtom,
  contactsSearchAtom,
  unreadByContactIdAtom,
} from "../../state/contacts/contactsList";
import { recentlyAddedContactIdAtom } from "../../state/contacts/contactForm";
import { lastVisibleMessageByContactIdAtom } from "../../state/contacts/displayContacts";
import { contactGroupsAtom } from "../../state/contacts/readModel";
import { useTranslation } from "../shell";
import {
  useDisplayContacts,
  useProxyPaymentCurrenciesOf,
  type DisplayContact,
  type ProxyPaymentCurrenciesOf,
} from "./useDisplayContacts";
import { useVisibleContacts } from "./useVisibleContacts";

/** How many unarchived contacts offer each currency in their profile status, most offered first. */
export const statusFilterSummary = (
  displayContacts: readonly DisplayContact[],
  currenciesOf: ProxyPaymentCurrenciesOf,
) => {
  const currencyCounts = new Map<string, number>();

  for (const contact of displayContacts) {
    if (isDeletedContact(contact)) continue;
    const normalizedNpub = normalizeNpubIdentifier(contact.npub ?? "");
    if (!normalizedNpub) continue;

    for (const currency of currenciesOf(normalizedNpub)) {
      currencyCounts.set(currency, (currencyCounts.get(currency) ?? 0) + 1);
    }
  }

  const currencies = [...currencyCounts.entries()]
    .sort((left, right) => {
      if (right[1] !== left[1]) return right[1] - left[1];
      return left[0].localeCompare(right[0]);
    })
    .map(([currency]) => currency);
  return {
    statusFilterCounts: currencyCounts,
    statusFilterCurrencies: currencies,
  };
};

/** The contacts tab's filter options and its pinned, conversation and other sections; `onContactsTab` offers the group filter. */
export const useContactsListView = (onContactsTab: boolean) => {
  const { lang, t } = useTranslation();
  const [activeGroup, setActiveGroup] = useAtom(activeContactGroupAtom);
  const contactsSearch = useAtomValue(contactsSearchAtom);
  const { displayContacts } = useDisplayContacts();
  const currenciesOf = useProxyPaymentCurrenciesOf();
  const { groupCounts, groupNames, ungroupedCount } =
    useAtomValue(contactGroupsAtom);
  const lastVisibleMessageByContactId = useAtomValue(
    lastVisibleMessageByContactIdAtom,
  );
  const unreadByContactId = useAtomValue(unreadByContactIdAtom);
  const recentlyAddedContactId = useAtomValue(recentlyAddedContactIdAtom);

  const contactNameCollator = React.useMemo(
    () =>
      new Intl.Collator(lang, {
        usage: "sort",
        numeric: true,
        sensitivity: "variant",
      }),
    [lang],
  );

  const contactsSearchParts = React.useMemo(() => {
    const normalized = normalizeSearchText(contactsSearch);
    if (!normalized) return [];
    return normalized.split(/\s+/).filter(Boolean);
  }, [contactsSearch]);

  const displayContactsSearchData = React.useMemo(() => {
    return displayContacts.map((contact) => {
      const idKey = (contact.id ?? "").trim();
      const groupNames = getContactGroups(contact);
      const normalizedNpub = normalizeNpubIdentifier(contact.npub ?? "");
      const statusFilterValues = normalizedNpub
        ? currenciesOf(normalizedNpub)
        : [];
      const haystack = [
        contact.name,
        contact.npub,
        contact.lnAddress,
        ...groupNames,
        contact.unknownPubkeyHex,
        ...statusFilterValues,
      ]
        .map((value) => normalizeSearchText(value ?? ""))
        .filter(Boolean)
        .join(" ");

      return {
        contact,
        idKey,
        groupNames,
        haystack,
        statusFilterValues,
      };
    });
  }, [currenciesOf, displayContacts]);

  const { statusFilterCounts, statusFilterCurrencies } = React.useMemo(
    () => statusFilterSummary(displayContacts, currenciesOf),
    [currenciesOf, displayContacts],
  );
  // A filter whose group or currency no contact has any more shows nothing, so it clears itself.
  React.useEffect(() => {
    if (!activeGroup || activeGroup === NO_GROUP_FILTER) return;
    const stale = isStatusFilterValue(activeGroup)
      ? !statusFilterCurrencies.includes(
          parseStatusFilterValue(activeGroup) ?? "",
        )
      : !groupNames.includes(activeGroup);
    if (stale) setActiveGroup(null);
  }, [activeGroup, groupNames, setActiveGroup, statusFilterCurrencies]);

  const contactFilterOptions = React.useMemo(() => {
    const options: Array<{ count: number; label: string; value: string }> = [];
    if (ungroupedCount > 0) {
      options.push({
        count: ungroupedCount,
        label: t("noGroup"),
        value: NO_GROUP_FILTER,
      });
    }
    for (const groupName of groupNames) {
      options.push({
        count: groupCounts.get(groupName) ?? 0,
        label: groupName,
        value: groupName,
      });
    }
    for (const currency of statusFilterCurrencies) {
      options.push({
        count: statusFilterCounts.get(currency) ?? 0,
        label: currency,
        value: buildStatusFilterValue(currency),
      });
    }
    return options.sort((left, right) => {
      const leftIsNoGroup = left.value === NO_GROUP_FILTER;
      const rightIsNoGroup = right.value === NO_GROUP_FILTER;
      if (leftIsNoGroup !== rightIsNoGroup) return leftIsNoGroup ? 1 : -1;
      if (right.count !== left.count) return right.count - left.count;
      return left.label.localeCompare(right.label);
    });
  }, [
    groupCounts,
    groupNames,
    statusFilterCounts,
    statusFilterCurrencies,
    t,
    ungroupedCount,
  ]);

  const visibleContacts = useVisibleContacts<DisplayContact>({
    activeGroup,
    contactNameCollator,
    contactsSearchData: displayContactsSearchData,
    contactsSearchParts,
    lastMessageByContactId: lastVisibleMessageByContactId,
    noGroupFilterValue: NO_GROUP_FILTER,
    pinnedContactId: recentlyAddedContactId,
    unreadByContactId,
  });

  return {
    contactFilterOptions,
    showGroupFilter:
      onContactsTab &&
      (groupNames.length + statusFilterCurrencies.length > 0 ||
        ungroupedCount > 0),
    visibleContacts,
  };
};
