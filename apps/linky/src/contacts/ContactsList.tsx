import { unreadDirectAtom } from "../chat/localReadCursor";
import { GroupConversationRow } from "./GroupConversations";
import { useGroupRows, type GroupRowEntry } from "./groupRows";
import { conversationPeer } from "./conversationPin";
import {
  conversationLabel,
  cutPreview,
  useDescribeEntity,
} from "./conversationLabel";
import {
  RegistryContext,
  useAtom,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import {
  chatMessagePlainText,
  formatChatMessagePreviewText,
} from "@linky-fit/linky-core/lib/chatMessageDisplay";
import { useTokenContactSend } from "@linky-fit/linky-core/react/wallet/useWalletTokens";
import { useCashuTokenMessageInfo } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { boundedMemo } from "@linky-fit/linky-core/utils/boundedMemo";
import { isDeletedMessage } from "@linky-fit/linky-core/lib/deletedMessage";
import { isStandaloneCashuTokenMessage } from "@linky-fit/linky-core/lib/tokenText";
import { parseProfileGeneralStatus } from "@linky-fit/linky-core/lib/nostrStatus";
import {
  useOpenContactCandidate,
  useOpenContactDetail,
  useOpenNewContactPage,
} from "@linky-fit/linky-core/react/contacts/useContactActions";
import {
  useContactEditor,
  useContactEditorParams,
} from "@linky-fit/linky-core/react/contacts/useContactEditor";
import { useContactsListView } from "@linky-fit/linky-core/react/contacts/useContactsList";
import {
  isContactsSearchExact,
  useContactsSearchPeer,
} from "@linky-fit/linky-core/react/contacts/useContactsSearchPeer";
import {
  useDisplayContacts,
  useNostrStatusByNpub,
  type DisplayContact,
} from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import {
  pinnedConversationKeysAtom,
  pinnedConversationPeers,
} from "@linky-fit/linky-core/react/contacts/usePinnedConversations";
import { useVisibleContactSections } from "@linky-fit/linky-core/react/contacts/useVisibleContactSections";
import { useActiveBankPaymentOfferContacts } from "@linky-fit/linky-core/react/messages/useBankPaymentOffers";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import {
  activeContactGroupAtom,
  contactsFilterOpenAtom,
  contactsSearchAtom,
} from "@linky-fit/linky-core/state/contacts/contactsList";
import { lastVisibleMessageByContactIdAtom } from "@linky-fit/linky-core/state/contacts/displayContacts";
import { contactsLoadedAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { tokenContactPickAtom } from "@linky-fit/linky-core/state/wallet/tokenActivity";
import {
  displayPrefsAtom,
  fiatRatesAtom,
} from "@linky-fit/linky-core/state/shell/displayPrefs";
import type { ContactRowLike } from "@linky-fit/linky-core/types/appTypes";
import {
  createContactNameFormatter,
  getContactName,
} from "@linky-fit/linky-core/utils/contactName";
import { formatDisplayAmountText } from "@linky-fit/linky-core/utils/displayAmounts";
import {
  formatContactMessageTimestamp,
  formatShortNpub,
} from "@linky-fit/linky-core/utils/formatting";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import {
  Chip,
  EmptyState,
  FloatingActionButton,
  floatingActionButtonClearance,
  IconButton,
  LoadingState,
  Notice,
  Row,
  ScrollView,
  Section,
  Stack,
  Text,
  TextField,
  VirtualList,
  keepInputFocus,
} from "@linky-fit/ui";
import {
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactElement,
} from "react";
import { useDiagnosticsState } from "../diagnostics/useDiagnosticsState";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { sendIssuedTokenOnce } from "../wallet/tokens/tokenSendsInFlight";
import { useCurrentRoute, useNavigate } from "../navigation/navigate";
import { paramId } from "../navigation/routes";
import type { SaltedId } from "../navigation/saltedId";
import { OnboardingChecklist } from "../guide/OnboardingChecklist";
import { ContactListRow, type ContactListRowProps } from "./ContactListRow";
import { ContactSearchCandidateRow } from "./ContactSearchCandidateRow";
import { NearbyContactsSection } from "./NearbyContactsSection";
import { useContactsNavigate } from "./useContactsNavigate";

const CONTACTS_ROUTE = { kind: "contacts" } as const;

type ConversationItem =
  | {
      readonly kind: "contact";
      readonly key: string;
      readonly row: ContactListRowProps;
    }
  | {
      readonly kind: "group";
      readonly key: string;
      readonly entry: GroupRowEntry;
      readonly pinned: boolean;
    };

type ListItem =
  | { readonly kind: "section"; readonly key: string; readonly title: string }
  | ConversationItem;

const keyOf = (item: ListItem) => item.key;

/** Each contact's row: its name, avatar, status and last message. */
const useContactRowProps = (openId: SaltedId | null) => {
  const { t } = useTranslation();
  const { displayContactById } = useDisplayContacts();
  const pictures = useNostrPictureByNpub();
  const statuses = useNostrStatusByNpub();
  const lastMessages = useAtomValue(lastVisibleMessageByContactIdAtom);
  const unread = useAtomValue(unreadDirectAtom);
  const pinnedKeys = useAtomValue(pinnedConversationKeysAtom);
  const { displayCurrency, lang } = useAtomValue(displayPrefsAtom);
  const fiatRates = useAtomValue(fiatRatesAtom);
  const salt = useAtomValue(deviceSaltAtom);
  const { push } = useNavigate();
  const openContactDetail = useOpenContactDetail(
    useContactsNavigate(CONTACTS_ROUTE),
  );
  const registry = useContext(RegistryContext);
  const { pendingCashuTokenContactPickId, sendCashuTokenToContact } =
    useTokenContactSend((id) => push({ kind: "chat", id }));
  const onSelect = useCallback(
    (contact: DisplayContact) => {
      if (!pendingCashuTokenContactPickId) {
        openContactDetail(contact);
        return;
      }
      // Taken from the registry, so a second press before the next render finds it gone.
      const tokenId = registry.get(tokenContactPickAtom);
      if (tokenId === null) return;
      registry.set(tokenContactPickAtom, null);
      void sendIssuedTokenOnce(registry, tokenId, () =>
        sendCashuTokenToContact(contact, tokenId),
      );
    },
    [
      openContactDetail,
      pendingCashuTokenContactPickId,
      registry,
      sendCashuTokenToContact,
    ],
  );
  const describeEntity = useDescribeEntity();
  const getCashuTokenMessageInfo = useCashuTokenMessageInfo();
  // One info object per preview text, so token rows keep their props until the wallet changes.
  const tokenInfoFor = useMemo(
    () => boundedMemo(getCashuTokenMessageInfo, 1_000),
    [getCashuTokenMessageInfo],
  );
  const formatName = useMemo(
    () => createContactNameFormatter(Array.from(displayContactById.values())),
    [displayContactById],
  );
  return useCallback(
    (contact: DisplayContact): ContactListRowProps => {
      const id = (contact.id ?? "").trim();
      const npub = normalizeNpubIdentifier(contact.npub ?? "");
      const last = lastMessages.get(id);
      const rawDirection = (last?.direction ?? "").trim();
      const direction =
        rawDirection === "in" || rawDirection === "out" ? rawDirection : null;
      const content = (last?.content ?? "").trim();
      const tokenInfo = last ? tokenInfoFor(content) : null;
      const formatAmount = (amountSat: number) =>
        formatDisplayAmountText(amountSat, {
          displayCurrency,
          fiatRates,
          lang,
        });
      const previewText = !last
        ? ""
        : tokenInfo && isStandaloneCashuTokenMessage(content)
          ? formatAmount(tokenInfo.amount ?? 0)
          : formatChatMessagePreviewText({
              content,
              deleted: isDeletedMessage(last),
              describeEntity,
              direction,
              formatDisplayedAmountText: formatAmount,
              t,
            });
      const time = last ? formatContactMessageTimestamp(last.createdAtSec) : "";
      const isUnread = unread.has(id);
      const peer = conversationPeer(contact);
      const name =
        formatName(contact) ||
        formatShortNpub(contact.npub ?? "") ||
        (contact.lnAddress ?? "").trim();
      return {
        contact,
        name,
        avatarName: getContactName(contact) || name,
        avatarUrl: contactPictureUrl(npub, pictures),
        status: npub
          ? parseProfileGeneralStatus(statuses[npub] ?? null).text
          : null,
        label: conversationLabel(
          { name, unread: isUnread, preview: previewText, time },
          t,
        ),
        preview: cutPreview(previewText),
        direction: previewText ? direction : null,
        entityText: chatMessagePlainText(content),
        tokenInfo,
        time,
        unread: isUnread,
        active:
          openId !== null &&
          id !== "" &&
          paramId("chat", "id", id, salt) === openId,
        peer,
        pinned:
          peer !== null && pinnedKeys.has(pinnedConversationPeers([peer])),
        onSelect,
      };
    },
    [
      describeEntity,
      displayCurrency,
      fiatRates,
      formatName,
      lang,
      lastMessages,
      onSelect,
      openId,
      pictures,
      pinnedKeys,
      salt,
      statuses,
      t,
      tokenInfoFor,
      unread,
    ],
  );
};

/** While an issued token waits for the contact to send it to: its amount, and cancelling, which returns it to the wallet. */
function TokenContactSendBanner() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { cancelPendingCashuContactSend, pendingCashuContactSend } =
    useTokenContactSend((id) => push({ kind: "chat", id }));
  if (!pendingCashuContactSend) return null;
  return (
    <Stack
      testID="token-contact-send-banner"
      paddingHorizontal="$xl"
      paddingTop="$sm"
    >
      <Notice
        solid
        icon="Send"
        title={t("cashuContactSendPendingBanner").replace(
          "{amount}",
          formatDisplayedAmountText(pendingCashuContactSend.amountSat),
        )}
        action={{
          label: t("cancel"),
          onPress: () => void cancelPendingCashuContactSend(),
        }}
      />
    </Stack>
  );
}

/** The profile a search names exactly when no contact matches it, to open or save. */
function SearchPeer({ search }: { readonly search: string }) {
  const { t } = useTranslation();
  const navigate = useContactsNavigate(CONTACTS_ROUTE);
  const { candidate, searching } = useContactsSearchPeer(search);
  const editor = useContactEditor(
    useContactEditorParams({
      screen: "other",
      selectedContactId: null,
      navigate,
    }),
  );
  const openContactCandidate = useOpenContactCandidate(navigate);
  if (candidate)
    return (
      <Section title={t("contactsSearchNotSaved")}>
        <ContactSearchCandidateRow
          testID="contacts-search-peer"
          candidate={candidate}
          isSavingContact={editor.isSavingContact}
          onAdd={(found) => void editor.addNewContactFromSearchResult(found)}
          onOpen={openContactCandidate}
        />
      </Section>
    );
  return searching ? (
    <LoadingState label={t("contactSearching")} />
  ) : (
    <EmptyState title={t("contactSearchNoResult")} />
  );
}

/** The search field and the group chips, or the filters still applied while it is closed. */
function ContactsFilter({
  alwaysOpen,
  options,
  showGroupFilter,
}: {
  readonly alwaysOpen: boolean;
  readonly options: ReadonlyArray<{ label: string; value: string }>;
  readonly showGroupFilter: boolean;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useAtom(contactsSearchAtom);
  const [activeGroup, setActiveGroup] = useAtom(activeContactGroupAtom);
  const filterOpen = useAtomValue(contactsFilterOpenAtom) || alwaysOpen;
  // Only opening the filter focuses the field; a filter left open stays unfocused.
  const [openedClosed] = useState(!filterOpen);
  const trimmed = search.trim();
  if (!filterOpen) {
    if (!trimmed && activeGroup === null) return null;
    const groupLabel =
      options.find((option) => option.value === activeGroup)?.label ??
      activeGroup;
    return (
      <Row gap="$sm" flexWrap="wrap" paddingVertical="$xs">
        {trimmed ? (
          <Chip
            label={`“${trimmed}”`}
            selected
            removable
            accessibilityLabel={t("contactsSearchClear")}
            onPress={() => setSearch("")}
          />
        ) : null}
        {groupLabel === null ? null : (
          <Chip
            label={groupLabel}
            selected
            removable
            accessibilityLabel={t("contactsFilterRemove").replace(
              "{filter}",
              groupLabel,
            )}
            onPress={() => setActiveGroup(null)}
          />
        )}
      </Row>
    );
  }
  return (
    <Stack gap="$sm" paddingBottom="$xs">
      <TextField
        label={t("contactsSearchPlaceholder")}
        hideLabel
        placeholder={t("contactsSearchPlaceholder")}
        value={search}
        onChangeText={setSearch}
        autoFocus={openedClosed}
        autoCapitalize="none"
        autoCorrect={false}
        enterKeyHint="search"
        testID="contacts-search"
        trailing={
          trimmed ? (
            <IconButton
              icon="X"
              size="sm"
              fullTouchTarget
              onMouseDown={keepInputFocus}
              variant="secondary"
              accessibilityLabel={t("contactsSearchClear")}
              onPress={() => setSearch("")}
            />
          ) : null
        }
      />
      {showGroupFilter ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          aria-label={t("group")}
        >
          <Row gap="$sm" paddingVertical="$xs">
            {options.map((option) => (
              <Chip
                key={option.value}
                label={option.label}
                selected={activeGroup === option.value}
                onPress={() =>
                  setActiveGroup(
                    activeGroup === option.value ? null : option.value,
                  )
                }
              />
            ))}
          </Row>
        </ScrollView>
      ) : null}
    </Stack>
  );
}

/**
 * The contacts tab: the search and group filter, the contacts in their
 * sections, and the add action. `inPane` is the list beside the detail on
 * wide screens, whose filter stays open.
 */
export function ContactsList({
  inPane = false,
}: {
  readonly inPane?: boolean;
}) {
  return inPane ? <PaneContactsList /> : <ContactsListBody inPane={false} />;
}

function PaneContactsList() {
  const route = useCurrentRoute();
  const openId =
    route &&
    (route.kind === "contact" ||
      route.kind === "contactEdit" ||
      route.kind === "contactPay" ||
      route.kind === "chat")
      ? route.id
      : null;
  return (
    <ContactsListBody
      inPane
      openId={openId}
      openGroupId={route?.kind === "groupConversation" ? route.id : null}
    />
  );
}

function ContactsListBody({
  inPane,
  openId = null,
  openGroupId = null,
}: {
  readonly inPane: boolean;
  readonly openId?: SaltedId | null;
  readonly openGroupId?: SaltedId | null;
}) {
  const { t } = useTranslation();
  const search = useAtomValue(contactsSearchAtom);
  const { contactFilterOptions, showGroupFilter, visibleContacts } =
    useContactsListView(true);
  const sections = useVisibleContactSections(
    useActiveBankPaymentOfferContacts(),
    visibleContacts,
  );
  const rowProps = useContactRowProps(openId);
  const header = useMemo(
    () => (
      <>
        <OnboardingChecklist />
        <NearbyContactsSection />
      </>
    ),
    [],
  );
  const groupRows = useGroupRows(openGroupId);
  const pinnedKeys = useAtomValue(pinnedConversationKeysAtom);
  const unreadAt = useAtomValue(unreadDirectAtom);
  const lastMessages = useAtomValue(lastVisibleMessageByContactIdAtom);
  const openNewContactPage = useOpenNewContactPage(
    useContactsNavigate(CONTACTS_ROUTE),
  );
  const items = useMemo((): readonly ListItem[] => {
    const contactItem = (contact: ContactRowLike): ConversationItem => ({
      kind: "contact",
      key: contact.id ?? "",
      row: rowProps(contact),
    });
    const groupItem = (entry: GroupRowEntry): ConversationItem => ({
      kind: "group",
      key: `group-${entry.id}`,
      entry,
      pinned: pinnedKeys.has(pinnedConversationPeers(entry.peers)),
    });
    // Direct and group conversations in one order: unread first, then the newest message.
    const orderOf = (item: ConversationItem): [number, number] => {
      if (item.kind === "group")
        return [item.entry.unreadAt, item.entry.lastAt];
      const id = item.key.trim();
      return [unreadAt.get(id) ?? 0, lastMessages.get(id)?.createdAtSec ?? 0];
    };
    const newestFirst = (a: ConversationItem, b: ConversationItem) => {
      const [aUnread, aLast] = orderOf(a);
      const [bUnread, bLast] = orderOf(b);
      return bUnread - aUnread || bLast - aLast;
    };
    const pinned: ConversationItem[] = [];
    const list: ListItem[] = [];
    const add = (rows: ConversationItem[], title: string) => {
      let started = false;
      for (const item of rows) {
        if (item.kind === "group" ? item.pinned : item.row.pinned) {
          pinned.push(item);
          continue;
        }
        if (!started)
          list.push({ kind: "section", key: `section-${title}`, title });
        started = true;
        list.push(item);
      }
    };
    add(sections.pinned.map(contactItem), t("newContacts"));
    add(sections.proxyPayments.map(contactItem), t("proxyPayments"));
    add(
      [
        ...sections.conversations.map(contactItem),
        ...groupRows.map(groupItem),
      ].sort(newestFirst),
      t("conversations"),
    );
    add(sections.others.map(contactItem), t("otherContacts"));
    if (pinned.length === 0) return list;
    const title = t("pinnedConversations");
    return [
      { kind: "section", key: `section-${title}`, title },
      ...pinned.sort(newestFirst),
      ...list,
    ];
  }, [groupRows, lastMessages, pinnedKeys, rowProps, sections, t, unreadAt]);
  useDiagnosticsState("ui.contactsList", {
    rows: items.length,
    conversations: sections.conversations.length,
  });
  const renderItem = useCallback(
    (item: ListItem): ReactElement =>
      item.kind === "section" ? (
        <Text eyebrow paddingTop="$md">
          {item.title}
        </Text>
      ) : item.kind === "group" ? (
        <GroupConversationRow entry={item.entry} pinned={item.pinned} />
      ) : (
        <ContactListRow {...item.row} />
      ),
    [],
  );
  const contactsLoaded = useAtomValue(contactsLoadedAtom);
  const emptyElement = useMemo(
    () =>
      !contactsLoaded ? (
        <LoadingState label={t("loading")} />
      ) : isContactsSearchExact(search) ? (
        <SearchPeer search={search} />
      ) : (
        <EmptyState
          title={t(search.trim() ? "contactSearchNoResult" : "noContactsYet")}
        />
      ),
    [contactsLoaded, search, t],
  );
  return (
    <Stack flex={1} gap="$none" position="relative">
      <TokenContactSendBanner />
      {/* Above the list, so it stays in view however far the list scrolled. */}
      <Stack paddingHorizontal="$xl" paddingTop="$sm">
        <ContactsFilter
          alwaysOpen={inPane}
          options={contactFilterOptions}
          // A single option filters nothing.
          showGroupFilter={contactFilterOptions.length > 1 && showGroupFilter}
        />
      </Stack>
      <VirtualList
        testID="contacts-list"
        data={items}
        keyOf={keyOf}
        renderItem={renderItem}
        empty={emptyElement}
        header={header}
        bottomInset={floatingActionButtonClearance}
      />
      <FloatingActionButton
        icon="Plus"
        label={t("add")}
        onPress={openNewContactPage}
        testID="contact-add-button"
        tourTarget="contact-add-button"
      />
    </Stack>
  );
}
