import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import { EmptyState, LoadingState, Section, Stack } from "@linky-fit/ui";
import React from "react";
import { ContactCard } from "../../components/ContactCard";
import { ContactsChecklist } from "../../components/ContactsChecklist";
import { ContactSearchCandidateRow } from "../../components/ContactSearchCandidateRow";
import {
  FloatingActionButton,
  floatingActionButtonClearance,
} from "../../components/FloatingActionButton";
import { useRouting } from "../../hooks/useRouting";
import { ContactsPage } from "../../pages/ContactsPage";
import { WalletPage } from "../../pages/WalletPage";
import { boundedMemo } from "@linky-fit/linky-core/utils/boundedMemo";
import { createContactNameFormatter } from "@linky-fit/linky-core/utils/contactName";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import {
  useOpenContactDetail,
  useOpenNewContactPage,
  useOpenContactCandidate,
} from "../hooks/contacts/useContactActions";
import { useContactEditorParams } from "../hooks/contacts/contactsNavigation";
import { useContactEditor } from "@linky-fit/linky-core/react/contacts/useContactEditor";
import {
  isContactsSearchExact,
  useContactsSearchPeer,
} from "@linky-fit/linky-core/react/contacts/useContactsSearchPeer";
import { useContactsListView } from "../hooks/contacts/useContactsList";
import {
  useDisplayContacts,
  useNostrStatusByNpub,
  useNpubMessageContactInfo,
  type DisplayContact,
} from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useStartContactsGuide } from "../hooks/guide/useContactsGuideControls";
import { useContactsOnboarding } from "../hooks/guide/useContactsOnboarding";
import { useMintIcons } from "../hooks/mint/useMintInfo";
import { useTranslation } from "../hooks/shell";
import { useScanCommands, useScanIsOpen } from "../hooks/shell/scan";
import { useActiveBankPaymentOfferContacts } from "@linky-fit/linky-core/react/messages/useBankPaymentOffers";
import { useChatIdOfMessage } from "../hooks/useSharedListing";
import { useCashuTokenMessageInfo } from "../hooks/wallet/useWalletInventory";
import { useTokenContactSend } from "../hooks/wallet/useWalletTokens";
import {
  activeContactGroupAtom,
  contactsFilterOpenAtom,
  contactsSearchAtom,
  contactsSearchInputRefAtom,
  unreadByContactIdAtom,
} from "@linky-fit/linky-core/state/contacts/contactsList";
import { lastVisibleMessageByContactIdAtom } from "@linky-fit/linky-core/state/contacts/displayContacts";
import type { ContactRowLike } from "@linky-fit/linky-core/types/appTypes";
import { getDesktopActiveContactId } from "./desktopRouteSection";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";

type ActiveBankPaymentOfferContacts = (nowSec: number) => {
  contactIds: ReadonlySet<string>;
  nextExpiryAtSec: number | null;
};

interface VisibleContactSections {
  conversations: ContactRowLike[];
  others: ContactRowLike[];
  pinned: ContactRowLike[];
  proxyPayments: ContactRowLike[];
}

const useVisibleContactSections = (
  activeBankPaymentOfferContacts: ActiveBankPaymentOfferContacts,
  visibleContacts: {
    conversations: ContactRowLike[];
    others: ContactRowLike[];
    pinned: ContactRowLike[];
  },
): VisibleContactSections => {
  const [nowSec, setNowSec] = React.useState(() => nowSeconds());
  const activeOffers = React.useMemo(
    () => activeBankPaymentOfferContacts(nowSec),
    [activeBankPaymentOfferContacts, nowSec],
  );

  React.useEffect(() => {
    if (activeOffers.nextExpiryAtSec === null) return;
    const timeoutId = setTimeout(
      () => setNowSec(nowSeconds()),
      Math.max(0, activeOffers.nextExpiryAtSec * 1_000 - Date.now() + 25),
    );
    return () => clearTimeout(timeoutId);
  }, [activeOffers.nextExpiryAtSec]);

  return React.useMemo(() => {
    const isProxyPaymentContact = (contact: ContactRowLike): boolean =>
      contact.isUnknownContact !== true &&
      activeOffers.contactIds.has((contact.id ?? "").trim());
    const proxyPayments = [
      ...visibleContacts.pinned,
      ...visibleContacts.conversations,
      ...visibleContacts.others,
    ].filter(isProxyPaymentContact);

    return {
      conversations: visibleContacts.conversations.filter(
        (contact) => !isProxyPaymentContact(contact),
      ),
      others: visibleContacts.others.filter(
        (contact) => !isProxyPaymentContact(contact),
      ),
      pinned: visibleContacts.pinned.filter(
        (contact) => !isProxyPaymentContact(contact),
      ),
      proxyPayments,
    };
  }, [activeOffers.contactIds, visibleContacts]);
};

/** A contact row with its last message and avatar; picking it sends a pending token there. */
const useContactCardRenderer = () => {
  const route = useRouting();
  const { displayContactById } = useDisplayContacts();
  const nostrPictureByNpub = useNostrPictureByNpub();
  const nostrStatusByNpub = useNostrStatusByNpub();
  const lastMessageByContactId = useAtomValue(
    lastVisibleMessageByContactIdAtom,
  );
  const unreadByContactId = useAtomValue(unreadByContactIdAtom);
  const getCashuTokenMessageInfo = useCashuTokenMessageInfo();
  // One info object per preview text, so token rows keep their props until the wallet changes.
  const tokenInfoFor = React.useMemo(
    () => boundedMemo(getCashuTokenMessageInfo, 1_000),
    [getCashuTokenMessageInfo],
  );
  const { getMintIconUrl, markMintIconFailed } = useMintIcons();
  const getNpubMessageContactInfo = useNpubMessageContactInfo();
  const { pendingCashuTokenContactPickId, sendCashuTokenToContact } =
    useTokenContactSend();
  const openContactDetail = useOpenContactDetail();
  const sharedListingChatId = useChatIdOfMessage(
    route.kind === "listing" ? route.messageId : null,
  );
  const activeContactId =
    getDesktopActiveContactId(route) ?? sharedListingChatId;

  const formatContactName = React.useMemo(
    () => createContactNameFormatter(Array.from(displayContactById.values())),
    [displayContactById],
  );

  const handleSelectContact = React.useCallback(
    (contact: DisplayContact) => {
      if (pendingCashuTokenContactPickId) {
        void sendCashuTokenToContact(contact, pendingCashuTokenContactPickId);
        return;
      }
      openContactDetail(contact);
    },
    [
      openContactDetail,
      pendingCashuTokenContactPickId,
      sendCashuTokenToContact,
    ],
  );

  return React.useCallback(
    (row: ContactRowLike): React.ReactNode => {
      const id = (row.id ?? "").trim();
      const contact = id ? displayContactById.get(id) : undefined;
      if (!contact) return null;
      const npub = normalizeNpubIdentifier(contact.npub ?? "");
      const last = lastMessageByContactId.get(id);
      const lastText = (last?.content ?? "").trim();
      return (
        <ContactCard
          key={contact.id ?? ""}
          contact={contact}
          nameLabel={formatContactName(contact)}
          avatarUrl={contactPictureUrl(npub, nostrPictureByNpub)}
          lastMessage={last ?? null}
          hasAttention={unreadByContactId.has(id)}
          isActive={(contact.id ?? "") === activeContactId}
          isUnknownContact={Boolean(contact.isUnknownContact)}
          statusText={npub ? (nostrStatusByNpub[npub] ?? null) : null}
          tokenInfo={lastText ? tokenInfoFor(lastText) : null}
          getMintIconUrl={getMintIconUrl}
          getNpubMessageContactInfo={getNpubMessageContactInfo}
          onSelect={handleSelectContact}
          onMintIconError={markMintIconFailed}
        />
      );
    },
    [
      activeContactId,
      displayContactById,
      formatContactName,
      getMintIconUrl,
      getNpubMessageContactInfo,
      handleSelectContact,
      lastMessageByContactId,
      markMintIconFailed,
      nostrPictureByNpub,
      nostrStatusByNpub,
      tokenInfoFor,
      unreadByContactId,
    ],
  );
};

/** The "Getting started" checklist while the user has not dismissed it. */
export const ContactsOnboardingCard = (): React.ReactElement | null => {
  const { t } = useTranslation();
  const {
    contactsOnboardingCelebrating,
    contactsOnboardingTasks,
    dismissContactsOnboarding,
    showContactsOnboarding,
  } = useContactsOnboarding();
  const startContactsGuide = useStartContactsGuide();
  if (!showContactsOnboarding) return null;
  return (
    <ContactsChecklist
      contactsOnboardingCelebrating={contactsOnboardingCelebrating}
      dismissContactsOnboarding={dismissContactsOnboarding}
      onShowHow={(key) => {
        startContactsGuide(
          key,
          contactsOnboardingTasks.tasks.some(
            (task) => task.key === key && task.done,
          ),
        );
      }}
      progressPercent={contactsOnboardingTasks.percent}
      t={t}
      tasks={contactsOnboardingTasks.tasks}
      tasksCompleted={contactsOnboardingTasks.done}
      tasksTotal={contactsOnboardingTasks.total}
    />
  );
};

const CONTACTS_ROUTE = { kind: "contacts" } as const;

/** The profile a search names exactly when no contact matches it, to open or save. */
const ContactsSearchPeer = ({
  search,
}: {
  search: string;
}): React.ReactElement | null => {
  const { t } = useTranslation();
  const { candidate, searching } = useContactsSearchPeer(search);
  const editor = useContactEditor(useContactEditorParams(CONTACTS_ROUTE));
  const openContactCandidate = useOpenContactCandidate();
  if (candidate) {
    return (
      <Section title={t("contactsSearchNotSaved")}>
        <ContactSearchCandidateRow
          testID="contacts-search-peer"
          candidate={candidate}
          isSavingContact={editor.isSavingContact}
          onAdd={(found) => void editor.addNewContactFromSearchResult(found)}
          onOpen={openContactCandidate}
          t={t}
        />
      </Section>
    );
  }
  return searching ? (
    <LoadingState label={t("contactSearching")} />
  ) : (
    <EmptyState title={t("contactSearchNoResult")} />
  );
};

const ContactsContent = ({
  filterAlwaysOpen,
  onboardingInList,
}: {
  filterAlwaysOpen: boolean;
  onboardingInList: boolean;
}): React.ReactElement => {
  const { t } = useTranslation();
  const [activeGroup, setActiveGroup] = useAtom(activeContactGroupAtom);
  const [contactsSearch, setContactsSearch] = useAtom(contactsSearchAtom);
  const contactsFilterOpen = useAtomValue(contactsFilterOpenAtom);
  const contactsSearchInputRef = useAtomValue(contactsSearchInputRefAtom);
  const { contactFilterOptions, showGroupFilter, visibleContacts } =
    useContactsListView();
  const renderContactCard = useContactCardRenderer();
  const visibleContactSections = useVisibleContactSections(
    useActiveBankPaymentOfferContacts(),
    visibleContacts,
  );
  const noContactMatches = Object.values(visibleContactSections).every(
    (section) => section.length === 0,
  );

  return (
    <ContactsPage
      onboardingContent={onboardingInList ? <ContactsOnboardingCard /> : null}
      contactsSearchInputRef={contactsSearchInputRef}
      contactsSearch={contactsSearch}
      filterOpen={contactsFilterOpen || filterAlwaysOpen}
      setContactsSearch={setContactsSearch}
      showGroupFilter={
        // A single option filters nothing.
        contactFilterOptions.length > 1 && (showGroupFilter || filterAlwaysOpen)
      }
      activeGroup={activeGroup}
      setActiveGroup={setActiveGroup}
      filterOptions={contactFilterOptions}
      visibleContacts={visibleContactSections}
      conversationsLabel={t("conversations")}
      otherContactsLabel={t("otherContacts")}
      renderContactCard={renderContactCard}
      searchPeer={
        noContactMatches && isContactsSearchExact(contactsSearch) ? (
          <ContactsSearchPeer search={contactsSearch} />
        ) : null
      }
      t={t}
    />
  );
};

const AddContactButton = (): React.ReactElement => {
  const { t } = useTranslation();
  const openNewContactPage = useOpenNewContactPage();
  return (
    <FloatingActionButton
      icon="UserPlus"
      label={t("addContact")}
      onPress={openNewContactPage}
      guide="contact-add-button"
      pinned
    />
  );
};

export const ContactsPane = (): React.ReactElement => (
  <>
    <Stack paddingBottom={floatingActionButtonClearance}>
      <ContactsContent filterAlwaysOpen={false} onboardingInList />
    </Stack>
    <AddContactButton />
  </>
);

export const DesktopContactsPane = (): React.ReactElement => (
  <>
    <ContactsContent filterAlwaysOpen onboardingInList />
    <AddContactButton />
  </>
);

export const WalletPane = (): React.ReactElement => {
  const { closeScan, openWalletScan } = useScanCommands();
  const scanIsOpen = useScanIsOpen();
  return (
    <WalletPage
      closeScan={closeScan}
      openScan={openWalletScan}
      scanIsOpen={scanIsOpen}
    />
  );
};
