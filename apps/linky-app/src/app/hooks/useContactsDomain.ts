import type { ContactsRepository } from "@linky-fit/linksync";
import {
  useAtom,
  useAtomSuspense,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import React from "react";
import { isStatusFilterValue } from "@linky-fit/linky-core/lib/nostrStatus";
import type { Route } from "../../types/route";
import { activeContactGroupAtom } from "@linky-fit/linky-core/state/contacts/contactsList";
import {
  contactGroupsAtom,
  contactRowsAtom,
  contactsAtom,
  conversationRowsAtom,
} from "@linky-fit/linky-core/state/contacts/readModel";
import { useConversationArchiveMigration } from "@linky-fit/linky-core/react/migrations/useConversationArchiveMigration";
import { useHiddenListingsMigration } from "@linky-fit/linky-core/react/collaboration/useHiddenListingsMigration";
import { hiddenListingsRepositoryAtom } from "@linky-fit/linky-core/state/session/store";
import { platformAtom } from "@linky-fit/linky-core/state/platform";

interface UseContactsDomainParams {
  accountHydrated: boolean;
  contacts: ContactsRepository;
  noGroupFilterValue: string;
  route: Route;
}

export const useContactsDomain = ({
  accountHydrated,
  contacts: contactsRepository,
  noGroupFilterValue,
  route,
}: UseContactsDomainParams) => {
  const [activeGroup, setActiveGroup] = useAtom(activeContactGroupAtom);

  const contactRows = useAtomValue(contactRowsAtom);
  const conversationRows = useAtomValue(conversationRowsAtom);
  useConversationArchiveMigration({
    contactRows,
    contactsRepository,
    conversationRows,
    hydrated: accountHydrated,
  });
  useHiddenListingsMigration({
    contactRows,
    contactsRepository,
    hiddenListingsRepository: useAtomSuspense(hiddenListingsRepositoryAtom)
      .value,
    hydrated: accountHydrated,
    kv: useAtomValue(platformAtom).kv,
  });

  const contacts = useAtomValue(contactsAtom);

  const { groupNames } = useAtomValue(contactGroupsAtom);

  React.useEffect(() => {
    if (!activeGroup) return;
    if (activeGroup === noGroupFilterValue) return;
    if (isStatusFilterValue(activeGroup)) return;
    if (!groupNames.includes(activeGroup)) {
      setActiveGroup(null);
    }
  }, [activeGroup, groupNames, noGroupFilterValue, setActiveGroup]);

  const selectedContact = React.useMemo(() => {
    const id =
      route.kind === "contact" ||
      route.kind === "contactEdit" ||
      route.kind === "contactPay" ||
      route.kind === "chat"
        ? route.id
        : route.kind === "bankPaymentOffer"
          ? route.chatId
          : null;

    if (!id) return null;
    return contacts.find((contact) => contact.id === id) ?? null;
  }, [contacts, route]);

  return {
    activeGroup,
    contacts,
    selectedContact,
    setActiveGroup,
  };
};
