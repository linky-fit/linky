import { encodeNpub, type Pubkey } from "@linky-fit/linkstr";
import {
  RegistryContext,
  useAtom,
  useAtomSet,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import type { BeaconState } from "@linky-fit/linky-core/lib/beaconCodec";
import {
  chatMessagePlainText,
  formatChatMessagePreviewText,
} from "@linky-fit/linky-core/lib/chatMessageDisplay";
import { getContactQueryPrefill } from "@linky-fit/linky-core/lib/contactQueryPrefill";
import { isDeletedMessage } from "@linky-fit/linky-core/lib/deletedMessage";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { hasMessageEntityPreview } from "@linky-fit/linky-core/lib/messageEntityPreview";
import {
  formatDisplayGeneralStatus,
  parseProfileGeneralStatus,
} from "@linky-fit/linky-core/lib/nostrStatus";
import { loadCachedProfile } from "@linky-fit/linky-core/lib/profileCache";
import type { CashuTokenMessageInfo } from "@linky-fit/linky-core/lib/tokenMessageInfo";
import {
  useBlockEditedContact,
  useDeleteContact,
  useOpenContactCandidate,
  useOpenContactDetail,
  useOpenContactPay,
  useOpenNewContactPage,
  useSetPubkeyBlocked,
} from "@linky-fit/linky-core/react/contacts/useContactActions";
import type { ContactSearchCandidate } from "@linky-fit/linky-core/react/contacts/useContactCandidates";
import {
  useContactEditor,
  useContactEditorParams,
  useContactEditorWatchers,
} from "@linky-fit/linky-core/react/contacts/useContactEditor";
import { useContactSearch } from "@linky-fit/linky-core/react/contacts/useContactSearch";
import { useContactsListView } from "@linky-fit/linky-core/react/contacts/useContactsList";
import {
  isContactsSearchExact,
  useContactsSearchPeer,
} from "@linky-fit/linky-core/react/contacts/useContactsSearchPeer";
import {
  useContacts,
  useDisplayContacts,
  useNostrStatusByNpub,
  useNpubMessageContactInfo,
  useProxyPaymentCurrenciesOf,
  type DisplayContact,
} from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useVerifiedNip05 } from "@linky-fit/linky-core/react/contacts/useVerifiedNip05";
import { useVisibleContactSections } from "@linky-fit/linky-core/react/contacts/useVisibleContactSections";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useActiveBankPaymentOfferContacts } from "@linky-fit/linky-core/react/messages/useBankPaymentOffers";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useContactRows } from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useMintIcons } from "@linky-fit/linky-core/react/wallet/useMintInfo";
import { useCashuTokenMessageInfo } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { useTokenContactSend } from "@linky-fit/linky-core/react/wallet/useWalletTokens";
import { blockListAtom } from "@linky-fit/linky-core/state/contacts/blockList";
import {
  activeContactGroupAtom,
  contactsFilterOpenAtom,
  contactsSearchAtom,
  unreadByContactIdAtom,
} from "@linky-fit/linky-core/state/contacts/contactsList";
import { lastVisibleMessageByContactIdAtom } from "@linky-fit/linky-core/state/contacts/displayContacts";
import { profileCacheAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import { contactGroupsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  displayPrefsAtom,
  fiatRatesAtom,
} from "@linky-fit/linky-core/state/shell/displayPrefs";
import { scanCommandsAtom } from "@linky-fit/linky-core/state/shell/scan";
import { payWithCashuEnabledAtom } from "@linky-fit/linky-core/state/wallet/prefs";
import { tokenContactPickAtom } from "@linky-fit/linky-core/state/wallet/tokenActivity";
import type {
  ContactFormState,
  ContactRowLike,
} from "@linky-fit/linky-core/types/appTypes";
import { boundedMemo } from "@linky-fit/linky-core/utils/boundedMemo";
import { FEEDBACK_CONTACT_NPUB } from "@linky-fit/linky-core/utils/constants";
import {
  getContactGroups,
  normalizeContactGroups,
} from "@linky-fit/linky-core/utils/contactGroups";
import {
  createContactNameFormatter,
  getContactName,
} from "@linky-fit/linky-core/utils/contactName";
import { formatDisplayAmountText } from "@linky-fit/linky-core/utils/displayAmounts";
import {
  firstName,
  formatContactMessageTimestamp,
  formatShortLightningAddress,
  formatShortNpub,
  getBestNostrName,
} from "@linky-fit/linky-core/utils/formatting";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import {
  Avatar,
  BrandMark,
  Button,
  Chip,
  ContactRow,
  EmptyState,
  FloatingActionButton,
  floatingActionButtonClearance,
  Icon,
  IconButton,
  keepInputFocus,
  ListRow,
  LoadingState,
  NearbyAvatar,
  NearbyRow,
  nearbyRowCapacity,
  Notice,
  OptionTile,
  Pill,
  Row,
  ScrollView,
  Section,
  Stack,
  Text,
  TextField,
  useTourTarget,
  VirtualList,
  type NearbyBadge,
} from "@linky-fit/ui";
import { Redirect } from "expo-router";
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { BeaconOffer } from "../beacon/BeaconSwitch";
import {
  useBeacon,
  useBeaconSupport,
  useIdentityScan,
  useNearbyContacts,
  useNearbyIdentities,
} from "../beacon/useBeacon";
import { CashuTokenPill, MessageEntityPreview } from "../chat/MessagePills";
import { useDiagnosticsState } from "../diagnostics/useDiagnosticsState";
import { OnboardingChecklist } from "../guide/Guide";
import { AppScreen } from "../navigation/AppScreen";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { useCurrentRoute, useNavigate, useRoute } from "../navigation/navigate";
import { paramId, routePath, type RouteOf } from "../navigation/routes";
import { contactScanTargetAtom } from "../scan/contactScanTarget";
import { sendIssuedTokenOnce } from "../wallet/tokens/tokenSendsInFlight";
import { useLoadedBalance } from "../wallet/useBalance";
import { readClipboardText, useCopyText } from "./clipboard";
import {
  useContactsNavigate,
  useNearbyCandidates,
  useRouteContact,
  type SavedContact,
} from "./useContactsNavigate";

const CONTACTS_ROUTE = { kind: "contacts" } as const;
const NEW_ROUTE = { kind: "contactNew" } as const;
const BLOCKED_ROUTE = { kind: "settingsBlocked" } as const;
const TRADE_BADGES = {
  buy: { key: "beaconTradeBuy", tone: "accent" },
  sell: { key: "beaconTradeSell", tone: "info" },
} as const;

function CandidateRow({
  candidate,
  isSavingContact,
  onAdd,
  onOpen,
  testID,
}: {
  readonly candidate: ContactSearchCandidate;
  readonly isSavingContact: boolean;
  readonly onAdd: (c: ContactSearchCandidate) => void;
  readonly onOpen: (c: ContactSearchCandidate) => void;
  readonly testID?: string;
}) {
  const { t } = useTranslation();
  const displayName =
    (candidate.name || candidate.query || "").trim() || t("contact");
  const opens = Boolean(candidate.existingContactId || candidate.isSelf);
  const checked = useVerifiedNip05(
    candidate.nip05Verified ? null : candidate.npub,
    candidate.nip05,
  );
  const verifiedNip05 = candidate.nip05Verified ? candidate.nip05 : checked;
  const showLn =
    Boolean(candidate.lnAddress) &&
    candidate.lnAddress.toLowerCase() !== verifiedNip05?.toLowerCase();
  return (
    <ListRow
      testID={testID}
      accessibilityLabel={displayName}
      onPress={() => onOpen(candidate)}
      chevron={false}
      leading={
        <Avatar name={displayName} uri={candidate.pictureUrl ?? undefined} />
      }
      title={
        <Text fontWeight="$semibold" numberOfLines={1}>
          {displayName}
        </Text>
      }
      description={
        <Stack gap="$xxs">
          {verifiedNip05 ? (
            <Row gap="$xs" alignItems="center">
              <Text
                variant="caption"
                color="$colorMuted"
                numberOfLines={1}
                flexShrink={1}
              >
                {formatShortLightningAddress(verifiedNip05)}
              </Text>
              <Stack aria-label={t("verifiedNip05")} role="img">
                <Icon name="Check" size="sm" color="$accent" />
              </Stack>
            </Row>
          ) : null}
          {showLn ? (
            <Text variant="caption" color="$colorMuted" numberOfLines={1}>
              {formatShortLightningAddress(candidate.lnAddress)}
            </Text>
          ) : null}
          <Text variant="caption" color="$colorMuted" numberOfLines={1}>
            {formatShortNpub(candidate.npub)}
          </Text>
        </Stack>
      }
      action={
        <Row gap="$sm" alignItems="center">
          {candidate.usesLinky ? (
            <BrandMark size="icon" accessibilityLabel={t("contactUsesLinky")} />
          ) : (
            <Stack aria-label={t("contactUsesNostr")} role="img">
              <Icon name="Nostr" color="$colorMuted" />
            </Stack>
          )}
          <Button
            icon={opens ? "User" : "UserPlus"}
            onPress={() => onAdd(candidate)}
            loading={isSavingContact}
            testID={opens ? "contact-candidate-open" : "contact-candidate-save"}
          >
            {opens ? t("openContact") : t("saveContact")}
          </Button>
        </Row>
      }
    />
  );
}

function NearbyContacts() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const { enabled, status, trade } = useBeacon();
  const ownTrade = enabled && status.running ? trade : "none";
  const nearby = useNearbyContacts();
  const contactRows = useContactRows();
  const { effectiveProfileName, effectiveProfilePicture } =
    useEffectiveProfile();
  const pictures = useNostrPictureByNpub();
  if (nearby.length === 0 && ownTrade === "none") return null;
  const badge = (s: BeaconState): NearbyBadge | undefined =>
    s === "nearby"
      ? undefined
      : { label: t(TRADE_BADGES[s].key), tone: TRADE_BADGES[s].tone };
  return (
    <Section title={t("nearby")}>
      <NearbyRow accessibilityLabel={t("nearby")}>
        {ownTrade === "none" ? null : (
          <NearbyAvatar
            name={effectiveProfileName ?? ""}
            imageUrl={effectiveProfilePicture ?? undefined}
            label={t("nearbyYou")}
            isSelf
            badge={badge(ownTrade)}
            onPress={() => push({ kind: "cash" })}
          />
        )}
        {nearby.map(({ pubkey, contactId, state }) => {
          const npub = encodeNpub(pubkey);
          const name =
            contactRows.find(({ id }) => id === contactId)?.name ??
            formatShortNpub(npub);
          return (
            <NearbyAvatar
              key={pubkey}
              name={name}
              imageUrl={pictures[npub] ?? undefined}
              label={firstName(name)}
              badge={badge(state)}
              onPress={() => push({ kind: "chat", id: contactId })}
            />
          );
        })}
      </NearbyRow>
    </Section>
  );
}

function NearbyContactsSection() {
  return useBeaconSupport() ? <NearbyContacts /> : null;
}

interface RowProps {
  readonly contact: DisplayContact;
  readonly name: string;
  readonly avatarName: string;
  readonly avatarUrl: string | null;
  readonly status: string | null;
  readonly preview: string;
  readonly direction: "in" | "out" | null;
  readonly entityText: string;
  readonly tokenInfo: CashuTokenMessageInfo | null;
  readonly time: string;
  readonly unread: boolean;
  readonly active: boolean;
  readonly onSelect: (contact: DisplayContact) => void;
}

function EntityRowPreview({
  content,
  direction,
  tokenInfo,
}: {
  readonly content: string;
  readonly direction: "in" | "out" | null;
  readonly tokenInfo: CashuTokenMessageInfo | null;
}) {
  const { getMintIconUrl } = useMintIcons();
  const getNpub = useNpubMessageContactInfo();
  const getToken = useCallback(() => tokenInfo, [tokenInfo]);
  return (
    <MessageEntityPreview
      content={content}
      direction={direction}
      getCashuTokenMessageInfo={getToken}
      getMintIconUrl={getMintIconUrl}
      getNpubMessageContactInfo={getNpub}
    />
  );
}

function TokenRowPreview({
  directionIcon,
  tokenInfo,
}: {
  readonly directionIcon: ReactNode;
  readonly tokenInfo: CashuTokenMessageInfo;
}) {
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { getMintIconUrl, markMintIconFailed } = useMintIcons();
  return (
    <Row gap="$xs">
      {directionIcon}
      <CashuTokenPill
        size="sm"
        mintIcon={getMintIconUrl(tokenInfo.mintUrl)}
        label={formatDisplayedAmountText(tokenInfo.amount ?? 0)}
        tone={
          !tokenInfo.isValid || tokenInfo.isHiddenTestMint
            ? "neutral"
            : "accent"
        }
        onMintIconError={markMintIconFailed}
      />
    </Row>
  );
}

const ContactListRow = memo(function ContactListRow(props: RowProps) {
  const cardTarget = useTourTarget("contact-card");
  const { contact, direction, entityText, tokenInfo, preview, onSelect } =
    props;
  const handlePress = useCallback(() => onSelect(contact), [contact, onSelect]);
  const dirIcon = direction ? (
    <Icon
      name={direction === "out" ? "ArrowUpRight" : "ArrowDownRight"}
      size="sm"
      color="$colorMuted"
    />
  ) : null;
  const previewNode: ReactNode = hasMessageEntityPreview(entityText) ? (
    <EntityRowPreview
      content={entityText}
      direction={direction}
      tokenInfo={tokenInfo}
    />
  ) : tokenInfo ? (
    <TokenRowPreview directionIcon={dirIcon} tokenInfo={tokenInfo} />
  ) : preview ? (
    <Row gap="$xs">
      {dirIcon}
      <Text
        variant="caption"
        color="$colorMuted"
        numberOfLines={1}
        flexShrink={1}
      >
        {preview}
      </Text>
    </Row>
  ) : undefined;
  return (
    <Stack
      ref={cardTarget}
      testID={`contact-row-${contact.isUnknownContact ? "unknown" : "saved"}`}
      data-unread={props.unread ? "true" : undefined}
    >
      <ContactRow
        name={props.name}
        avatarName={props.avatarName}
        avatarUri={props.avatarUrl ?? undefined}
        status={props.status ?? undefined}
        preview={previewNode}
        time={props.time || undefined}
        unread={props.unread}
        badge={contact.isUnknownContact ? "?" : undefined}
        selected={props.active}
        onPress={handlePress}
      />
    </Stack>
  );
});

type ListItem =
  | { readonly kind: "section"; readonly key: string; readonly title: string }
  | { readonly kind: "contact"; readonly key: string; readonly row: RowProps };
const keyOf = (i: ListItem) => i.key;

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
  const openCandidate = useOpenContactCandidate(navigate);
  if (candidate)
    return (
      <Section title={t("contactsSearchNotSaved")}>
        <CandidateRow
          testID="contacts-search-peer"
          candidate={candidate}
          isSavingContact={editor.isSavingContact}
          onAdd={(f) => void editor.addNewContactFromSearchResult(f)}
          onOpen={openCandidate}
        />
      </Section>
    );
  return searching ? (
    <LoadingState label={t("contactSearching")} />
  ) : (
    <EmptyState title={t("contactSearchNoResult")} />
  );
}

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
  const [openedClosed] = useState(!filterOpen);
  const trimmed = search.trim();
  if (!filterOpen) {
    if (!trimmed && activeGroup === null) return null;
    const groupLabel =
      options.find((o) => o.value === activeGroup)?.label ?? activeGroup;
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
        {groupLabel !== null ? (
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
        ) : null}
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
            {options.map((o) => (
              <Chip
                key={o.value}
                label={o.label}
                selected={activeGroup === o.value}
                onPress={() =>
                  setActiveGroup(activeGroup === o.value ? null : o.value)
                }
              />
            ))}
          </Row>
        </ScrollView>
      ) : null}
    </Stack>
  );
}

const LIST_HEADER = (
  <>
    <OnboardingChecklist />
    <NearbyContactsSection />
  </>
);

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
  return <ContactsListBody inPane openId={openId} />;
}

export function ContactsList({
  inPane = false,
}: {
  readonly inPane?: boolean;
}) {
  return inPane ? (
    <PaneContactsList />
  ) : (
    <ContactsListBody inPane={false} openId={null} />
  );
}

function ContactsListBody({
  inPane,
  openId,
}: {
  readonly inPane: boolean;
  readonly openId: string | null;
}) {
  const { t } = useTranslation();
  const search = useAtomValue(contactsSearchAtom);
  const { contactFilterOptions, showGroupFilter, visibleContacts } =
    useContactsListView(true);
  const sections = useVisibleContactSections(
    useActiveBankPaymentOfferContacts(),
    visibleContacts,
  );
  const { displayContactById } = useDisplayContacts();
  const pictures = useNostrPictureByNpub();
  const statuses = useNostrStatusByNpub();
  const lastMessages = useAtomValue(lastVisibleMessageByContactIdAtom);
  const unread = useAtomValue(unreadByContactIdAtom);
  const { displayCurrency, lang } = useAtomValue(displayPrefsAtom);
  const fiatRates = useAtomValue(fiatRatesAtom);
  const salt = useAtomValue(deviceSaltAtom);
  const { push } = useNavigate();
  const nav = useContactsNavigate(CONTACTS_ROUTE);
  const openContactDetail = useOpenContactDetail(nav);
  const openNewContactPage = useOpenNewContactPage(nav);
  const registry = useContext(RegistryContext);
  const { pendingCashuTokenContactPickId, sendCashuTokenToContact } =
    useTokenContactSend((id) => push({ kind: "chat", id }));
  const onSelect = useCallback(
    (c: DisplayContact) => {
      if (!pendingCashuTokenContactPickId) return openContactDetail(c);
      const tokenId = registry.get(tokenContactPickAtom);
      if (tokenId === null) return;
      registry.set(tokenContactPickAtom, null);
      void sendIssuedTokenOnce(registry, tokenId, () =>
        sendCashuTokenToContact(c, tokenId),
      );
    },
    [
      openContactDetail,
      pendingCashuTokenContactPickId,
      registry,
      sendCashuTokenToContact,
    ],
  );
  const getTokenInfo = useCashuTokenMessageInfo();
  const tokenInfoFor = useMemo(
    () => boundedMemo(getTokenInfo, 1_000),
    [getTokenInfo],
  );
  const formatName = useMemo(
    () => createContactNameFormatter(Array.from(displayContactById.values())),
    [displayContactById],
  );

  const items = useMemo(() => {
    const list: ListItem[] = [];
    const add = (cs: ReadonlyArray<ContactRowLike>, title?: string) => {
      if (cs.length === 0) return;
      if (title) list.push({ kind: "section", key: `section-${title}`, title });
      for (const c of cs) {
        const id = (c.id ?? "").trim();
        const npub = normalizeNpubIdentifier(c.npub ?? "");
        const last = lastMessages.get(id);
        const rawDir = (last?.direction ?? "").trim();
        const dir = rawDir === "in" || rawDir === "out" ? rawDir : null;
        const previewText = last
          ? formatChatMessagePreviewText({
              content: (last.content ?? "").trim(),
              deleted: isDeletedMessage(last),
              direction: dir,
              formatDisplayedAmountText: (sat) =>
                formatDisplayAmountText(sat, {
                  displayCurrency,
                  fiatRates,
                  lang,
                }),
              t,
            })
          : "";
        const name =
          formatName(c) ||
          formatShortNpub(c.npub ?? "") ||
          (c.lnAddress ?? "").trim();
        list.push({
          kind: "contact",
          key: c.id ?? "",
          row: {
            contact: c,
            name,
            avatarName: getContactName(c) || name,
            avatarUrl: contactPictureUrl(npub, pictures),
            status: npub
              ? parseProfileGeneralStatus(statuses[npub] ?? null).text
              : null,
            preview:
              previewText.length > 40
                ? `${previewText.slice(0, 40)}…`
                : previewText,
            direction: previewText ? dir : null,
            entityText: last
              ? chatMessagePlainText((last.content ?? "").trim())
              : "",
            tokenInfo: last ? tokenInfoFor((last.content ?? "").trim()) : null,
            time: last ? formatContactMessageTimestamp(last.createdAtSec) : "",
            unread: unread.has(id),
            active:
              openId !== null &&
              id !== "" &&
              paramId("chat", "id", id, salt) === openId,
            onSelect,
          },
        });
      }
    };
    add(sections.pinned);
    add(sections.proxyPayments, t("proxyPayments"));
    add(sections.conversations, t("conversations"));
    add(sections.others, t("otherContacts"));
    return list;
  }, [
    displayCurrency,
    fiatRates,
    formatName,
    lang,
    lastMessages,
    onSelect,
    openId,
    pictures,
    salt,
    sections,
    statuses,
    t,
    tokenInfoFor,
    unread,
  ]);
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
      ) : (
        <ContactListRow {...item.row} />
      ),
    [],
  );
  const emptyElement = useMemo(
    () =>
      isContactsSearchExact(search) ? (
        <SearchPeer search={search} />
      ) : (
        <EmptyState title={t("noContactsYet")} />
      ),
    [search, t],
  );
  return (
    <Stack flex={1} gap="$none" position="relative">
      <TokenContactSendBanner />
      <Stack paddingHorizontal="$xl" paddingTop="$sm">
        <ContactsFilter
          alwaysOpen={inPane}
          options={contactFilterOptions}
          showGroupFilter={contactFilterOptions.length > 1 && showGroupFilter}
        />
      </Stack>
      <VirtualList
        testID="contacts-list"
        data={items}
        keyOf={keyOf}
        renderItem={renderItem}
        empty={emptyElement}
        header={LIST_HEADER}
        bottomInset={floatingActionButtonClearance}
      />
      <FloatingActionButton
        icon="UserPlus"
        label={t("addContact")}
        onPress={openNewContactPage}
        testID="contact-add-button"
        tourTarget="contact-add-button"
      />
    </Stack>
  );
}

const publicTrailing = (
  value: string | undefined,
  action: ReactNode,
): ReactNode =>
  action ? (
    <Row gap="$xs" flexShrink={1}>
      {value ? (
        <Text
          variant="caption"
          color="$colorMuted"
          numberOfLines={1}
          flexShrink={1}
        >
          {value}
        </Text>
      ) : null}
      {action}
    </Row>
  ) : (
    value
  );

function ContactFields({
  form,
  groupNames,
  includeNpub = false,
  lightningAction,
  lightningPlaceholder,
  lightningPublicValue,
  nameAction,
  namePlaceholder,
  namePublicValue,
  setForm,
}: {
  readonly form: ContactFormState;
  readonly groupNames: ReadonlyArray<string>;
  readonly includeNpub?: boolean;
  readonly lightningAction?: ReactNode;
  readonly lightningPlaceholder?: string;
  readonly lightningPublicValue?: string;
  readonly nameAction?: ReactNode;
  readonly namePlaceholder?: string;
  readonly namePublicValue?: string;
  readonly setForm: (value: ContactFormState) => void;
}) {
  const groupTarget = useTourTarget("contact-group");
  const { t } = useTranslation();
  const [groupInput, setGroupInput] = useState("");
  const allGroups = normalizeContactGroups([...form.groups, ...groupNames]);
  const addGroup = (value: string) => {
    const groups = normalizeContactGroups([...form.groups, value]);
    if (groups.length === form.groups.length) return;
    setForm({ ...form, groups });
    setGroupInput("");
  };
  return (
    <Stack gap="$md">
      <TextField
        label={t("name")}
        value={form.name}
        onChangeText={(name) => setForm({ ...form, name })}
        placeholder={namePlaceholder ?? t("namePlaceholder")}
        trailing={publicTrailing(namePublicValue, nameAction)}
        testID="contact-name"
      />
      {includeNpub ? (
        <TextField
          label={t("npub")}
          value={form.npub}
          onChangeText={(npub) => setForm({ ...form, npub })}
          placeholder={t("npubPlaceholder")}
          autoCapitalize="none"
          autoCorrect={false}
          testID="contact-npub"
        />
      ) : null}
      <TextField
        label={t("lightningAddress")}
        value={form.lnAddress}
        onChangeText={(lnAddress) => setForm({ ...form, lnAddress })}
        placeholder={lightningPlaceholder ?? t("lightningAddressPlaceholder")}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        trailing={publicTrailing(lightningPublicValue, lightningAction)}
        testID="contact-ln-address"
      />
      <Stack gap="$xs" ref={groupTarget}>
        <Text variant="label" color="$colorSubtle">
          {t("group")}
        </Text>
        {allGroups.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <Row gap="$sm" role="group" aria-label={t("group")}>
              {allGroups.map((g) => {
                const selected = form.groups.includes(g);
                return (
                  <Chip
                    key={g}
                    label={g}
                    selected={selected}
                    onPress={() =>
                      selected
                        ? setForm({
                            ...form,
                            groups: form.groups.filter((x) => x !== g),
                          })
                        : addGroup(g)
                    }
                  />
                );
              })}
            </Row>
          </ScrollView>
        ) : null}
        <TextField
          label={t("group")}
          hideLabel
          value={groupInput}
          onChangeText={(text) =>
            text.endsWith(",")
              ? addGroup(text.slice(0, -1))
              : setGroupInput(text)
          }
          onBlur={() => addGroup(groupInput)}
          onSubmitEditing={() => addGroup(groupInput)}
          submitBehavior="submit"
          placeholder={t("groupPlaceholder")}
          testID="contact-group"
        />
      </Stack>
    </Stack>
  );
}

function ContactDetail({
  route,
  contact,
}: {
  readonly route: RouteOf<"contact">;
  readonly contact: SavedContact;
}) {
  const { t } = useTranslation();
  const { kv } = useAtomValue(platformAtom);
  const { push } = useNavigate();
  const copyText = useCopyText();
  const pictures = useNostrPictureByNpub();
  const statuses = useNostrStatusByNpub();
  const currenciesOf = useProxyPaymentCurrenciesOf();
  const payWithCashuEnabled = useAtomValue(payWithCashuEnabledAtom);
  const openContactPay = useOpenContactPay(useContactsNavigate(route));
  const balance = useLoadedBalance();
  const npub = normalizeNpubIdentifier(contact.npub ?? "");
  const ln = (contact.lnAddress ?? "").trim();
  const nip05Npub = ln ? npub : null;
  const claimedNip05 = useMemo(
    () => (nip05Npub ? loadCachedProfile(kv, nip05Npub)?.metadata.nip05 : null),
    [kv, nip05Npub],
  );
  const verifiedNip05 = useVerifiedNip05(nip05Npub, claimedNip05);
  const name = (contact.name ?? "").trim();
  const groups = getContactGroups(contact);
  const canMessage = Boolean(npub);
  const verified =
    Boolean(verifiedNip05) && verifiedNip05?.toLowerCase() === ln.toLowerCase();
  const canPay = ln.length > 0 || (payWithCashuEnabled && canMessage);
  const canStartPay =
    balance !== null && balance.cashuBalance > 0 && !balance.cashuIsBusy;
  const isFeedback = npub === FEEDBACK_CONTACT_NPUB;
  const status = formatDisplayGeneralStatus({
    status: npub ? (statuses[npub] ?? null) : null,
    currencies: npub ? currenciesOf(npub) : [],
    providesLabel: t("contactStatusProvides"),
  });
  return (
    <Stack gap="$md" testID="contact-detail">
      <Stack alignItems="center" gap="$sm">
        <Avatar
          name={name}
          uri={contactPictureUrl(npub, pictures) ?? undefined}
          size="lg"
        />
        <Text variant="display" textAlign="center" numberOfLines={2}>
          {name || t("contact")}
        </Text>
        {status ? (
          <Text variant="label" color="$colorMuted" textAlign="center">
            {status}
          </Text>
        ) : null}
        {groups.length > 0 ? (
          <Row gap="$sm" flexWrap="wrap" justifyContent="center">
            {groups.map((g) => (
              <Pill key={g} label={g} tone="neutral" />
            ))}
          </Row>
        ) : null}
        {ln ? (
          <Button
            variant="ghost"
            size="sm"
            icon={verified ? "Check" : "Zap"}
            onPress={() => void copyText(ln)}
            aria-label={
              verified ? `${t("verifiedNip05")}: ${ln}` : t("lightningAddress")
            }
          >
            {formatShortLightningAddress(ln)}
          </Button>
        ) : null}
        {npub ? (
          <Button
            variant="ghost"
            size="sm"
            icon="Copy"
            onPress={() => void copyText(npub)}
            aria-label={`${t("copy")} ${t("npub")}`}
          >
            {formatShortNpub(npub)}
          </Button>
        ) : null}
      </Stack>
      {canPay || canMessage ? (
        <Row gap="$sm" alignItems="stretch" marginTop="$sm">
          {canMessage ? (
            <OptionTile
              flex={1}
              icon={isFeedback ? "MessageCircle" : "MessageCircleMore"}
              label={isFeedback ? t("feedback") : t("sendMessage")}
              onPress={() => push({ kind: "chat", id: contact.id })}
            />
          ) : null}
          {canPay ? (
            <OptionTile
              flex={1}
              icon={isFeedback ? "HeartHandshake" : "HandCoins"}
              label={isFeedback ? t("donate") : t("pay")}
              backgroundColor="$accentSoft"
              testID="contact-pay"
              disabled={!canStartPay}
              onPress={() => openContactPay(contact.id)}
            />
          ) : null}
        </Row>
      ) : null}
    </Stack>
  );
}

export function ContactScreen() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const route = useRoute("contact");
  const contact = useRouteContact("contact");
  if (route === null || contact._tag === "NotFound")
    return <Redirect href={routePath({ kind: "contacts" })} />;
  return (
    <AppScreen
      route={route}
      trailing={
        contact._tag === "Found" ? (
          <IconButton
            icon="Pencil"
            size="sm"
            accessibilityLabel={t("editContact")}
            testID="contact-edit"
            onPress={() => push({ kind: "contactEdit", id: contact.value.id })}
          />
        ) : null
      }
    >
      {contact._tag === "Loading" ? (
        <LoadingState label={t("loading")} />
      ) : (
        <ContactDetail route={route} contact={contact.value} />
      )}
    </AppScreen>
  );
}

function ContactEditor({
  route,
  contact,
}: {
  readonly route: RouteOf<"contactEdit">;
  readonly contact: SavedContact;
}) {
  const { t } = useTranslation();
  const navigate = useContactsNavigate(route);
  const params = useContactEditorParams({
    screen: "contactEdit",
    selectedContactId: contact.id,
    navigate,
  });
  useContactEditorWatchers(params);
  const editor = useContactEditor(params);
  const { form, editingId } = editor;
  const { groupNames } = useAtomValue(contactGroupsAtom);
  const blockContact = useBlockEditedContact(editingId, navigate);
  const deleteContact = useDeleteContact(navigate);
  const pubName = editor.selectedContactPublicProfile.name;
  const pubLn = editor.selectedContactPublicProfile.lnAddress;
  const restore = (field: "name" | "lnAddress") => (
    <IconButton
      icon="RefreshCcw"
      size="sm"
      fullTouchTarget
      accessibilityLabel={t("restore")}
      onPress={() => editor.resetEditedContactFieldFromNostr(field)}
    />
  );
  return (
    <AppScreen
      route={route}
      trailing={
        <IconButton
          icon="Trash2"
          size="sm"
          variant="ghost"
          accessibilityLabel={t("deleteContact")}
          testID="contact-delete"
          onPress={() => void deleteContact(contact.id)}
        />
      }
      footer={
        <>
          {editor.contactEditsSavable ? (
            <Button
              icon="Save"
              onPress={() => void editor.handleSaveContact()}
              loading={editor.isSavingContact}
              testID="contact-save"
            >
              {t("saveChanges")}
            </Button>
          ) : null}
          {blockContact ? (
            <Button
              variant="secondary"
              icon="Ban"
              onPress={blockContact}
              testID="contact-block"
            >
              {t("blockContact")}
            </Button>
          ) : null}
        </>
      }
    >
      <ContactFields
        form={form}
        groupNames={groupNames}
        includeNpub
        nameAction={
          form.npub.trim() && form.name.trim() ? restore("name") : null
        }
        namePlaceholder={pubName || t("namePlaceholder")}
        namePublicValue={
          pubName && form.name.trim() && form.name.trim() !== pubName
            ? pubName
            : ""
        }
        lightningAction={
          form.npub.trim() && form.lnAddress.trim()
            ? restore("lnAddress")
            : null
        }
        lightningPlaceholder={pubLn || t("lightningAddressPlaceholder")}
        lightningPublicValue={
          pubLn &&
          form.lnAddress.trim() &&
          form.lnAddress.trim().toLowerCase() !== pubLn.toLowerCase()
            ? pubLn
            : ""
        }
        setForm={editor.setForm}
      />
    </AppScreen>
  );
}

export function ContactEditScreen() {
  const { t } = useTranslation();
  const route = useRoute("contactEdit");
  const contact = useRouteContact("contactEdit");
  if (route === null || contact._tag === "NotFound")
    return <Redirect href={routePath({ kind: "contacts" })} />;
  if (contact._tag === "Loading")
    return (
      <AppScreen route={route}>
        <LoadingState label={t("loading")} />
      </AppScreen>
    );
  return <ContactEditor route={route} contact={contact.value} />;
}

export function ContactNewScreen() {
  const { t } = useTranslation();
  const navigate = useContactsNavigate(NEW_ROUTE);
  const params = useContactEditorParams({
    screen: "contactNew",
    selectedContactId: null,
    navigate,
  });
  useContactEditorWatchers(params);
  const editor = useContactEditor(params);
  const {
    form,
    setForm,
    contactNewStep: step,
    setContactNewStep,
    addNewContactFromIdentifier,
  } = editor;
  const { groupNames } = useAtomValue(contactGroupsAtom);
  const openCandidate = useOpenContactCandidate(navigate);
  const search = useContactSearch({
    query: form.npub,
    searchNewContact: editor.searchNewContact,
    step,
    t,
  });
  const [rowWidth, setRowWidth] = useState<number | null>(null);
  const scan = useAtomValue(scanCommandsAtom);
  const scanTarget = useTourTarget("scan-contact-button");
  const setContactScanTarget = useAtomSet(contactScanTargetAtom);
  useEffect(() => {
    setContactScanTarget({ add: addNewContactFromIdentifier });
    return () => setContactScanTarget(null);
  }, [addNewContactFromIdentifier, setContactScanTarget]);
  useEffect(() => {
    if (form.lnAddress.trim()) setContactNewStep("details");
  }, [form.lnAddress, setContactNewStep]);

  const beaconSupported = useBeaconSupport();
  useIdentityScan();
  const nearbyCandidates = useNearbyCandidates(
    useNearbyIdentities(),
    editor.searchNewContact,
  );
  const suggestedPeople = useMemo(() => {
    const seen = new Set<string>();
    const people: { badge: NearbyBadge; candidate: ContactSearchCandidate }[] =
      [];
    const add = (c: ContactSearchCandidate, badge: NearbyBadge) => {
      if (seen.has(c.npub)) return;
      seen.add(c.npub);
      people.push({ badge, candidate: c });
    };
    for (const c of nearbyCandidates)
      add(c, { label: t("nearby"), tone: "accent" });
    for (const s of editor.contactSuggestions)
      add(
        {
          ...s,
          isExactMatch: false,
          nip05: "",
          nip05Verified: false,
          usesLinky: true,
        },
        { label: t("contactSuggestionNew"), tone: "neutral" },
      );
    return people.slice(0, rowWidth === null ? 3 : nearbyRowCapacity(rowWidth));
  }, [editor.contactSuggestions, nearbyCandidates, rowWidth, t]);

  const isDetails = step === "details";
  return (
    <AppScreen
      route={NEW_ROUTE}
      onBack={isDetails ? () => setContactNewStep("search") : undefined}
      footer={
        isDetails ? (
          <Button
            icon="Save"
            onPress={() => void editor.handleSaveContact()}
            loading={editor.isSavingContact}
            testID="contact-save"
          >
            {t("saveContact")}
          </Button>
        ) : undefined
      }
    >
      {isDetails ? (
        <ContactFields form={form} groupNames={groupNames} setForm={setForm} />
      ) : (
        <Stack
          gap="$md"
          onLayout={({ nativeEvent }) =>
            nativeEvent.layout.width > 0 &&
            setRowWidth(nativeEvent.layout.width)
          }
        >
          <Text color="$colorMuted">{t("contactNewIntro")}</Text>
          <Button
            icon="ScanLine"
            onPress={() => scan?.read().openScan()}
            disabled={scan === null || editor.isSavingContact}
            ref={scanTarget}
            testID="scan-contact-button"
          >
            {t("contactLoadQr")}
          </Button>
          <TextField
            label={t("contactSearchLabel")}
            value={form.npub}
            onChangeText={(npub) => {
              search.queryTyped();
              setForm({ ...form, npub });
            }}
            onSubmitEditing={() => void search.runSearch()}
            placeholder={t("contactSearchPlaceholder")}
            autoCapitalize="none"
            autoCorrect={false}
            enterKeyHint="search"
            testID="contact-search-input"
            trailing={
              <IconButton
                icon="ClipboardPaste"
                size="sm"
                fullTouchTarget
                onMouseDown={keepInputFocus}
                accessibilityLabel={t("paste")}
                onPress={() =>
                  void readClipboardText().then((q) => {
                    const v = q.trim();
                    if (v) {
                      setForm({ ...form, npub: v });
                      search.searchPasted(v);
                    }
                  })
                }
              />
            }
          />
          {search.canCreateContactFromSearch ? (
            <Button
              variant="secondary"
              alignSelf="flex-start"
              onPress={() => {
                const prefill = getContactQueryPrefill(search.searchQuery);
                setForm({
                  groups: [],
                  lnAddress: prefill.lnAddress,
                  name: prefill.name,
                  npub: "",
                });
                search.clearSearchFeedback();
                setContactNewStep("details");
              }}
              testID="contact-create-from-query"
            >
              {search.queryIsLightningAddress
                ? t("contactSaveLightningAddress")
                : t("contactSearchCreateFromQuery")}
            </Button>
          ) : null}
          {search.searchResults ? (
            <Stack gap="$xs">
              {search.searchResults.contacts.map((c) => (
                <CandidateRow
                  key={c.npub}
                  testID="contact-new-search-result"
                  candidate={c}
                  isSavingContact={editor.isSavingContact}
                  onAdd={(f) => void editor.addNewContactFromSearchResult(f)}
                  onOpen={openCandidate}
                />
              ))}
            </Stack>
          ) : null}
          {search.searchError ? (
            <Notice tone="danger" title={search.searchError} />
          ) : null}
          {search.showSearchLoader ? (
            <LoadingState label={t("contactSearching")} />
          ) : null}
          {beaconSupported ? <BeaconOffer context="contacts" /> : null}
          {!search.searchQuery && suggestedPeople.length > 0 ? (
            <Stack paddingTop="$xxl">
              <Section title={t("contactSuggestionsTitle")}>
                <NearbyRow accessibilityLabel={t("contactSuggestionsTitle")}>
                  {suggestedPeople.map(({ badge, candidate }) => {
                    const name =
                      (candidate.name || candidate.query || "").trim() ||
                      t("contact");
                    return (
                      <NearbyAvatar
                        key={candidate.npub}
                        name={name}
                        imageUrl={candidate.pictureUrl ?? undefined}
                        label={firstName(name)}
                        badge={badge}
                        onPress={() =>
                          void editor.addNewContactFromSearchResult(candidate)
                        }
                      />
                    );
                  })}
                </NearbyRow>
              </Section>
            </Stack>
          ) : null}
        </Stack>
      )}
    </AppScreen>
  );
}

export function BlockedScreen() {
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const contacts = useContacts();
  const profiles = useAtomValue(profileCacheAtom);
  const setPubkeyBlocked = useSetPubkeyBlocked();
  const blocked = useAtomValue(blockListAtom);
  const nameByNpub = new Map(
    contacts.flatMap((c) => {
      const npub = normalizeNpubIdentifier(c.npub ?? "");
      const name = getContactName(c);
      return npub && name ? [[npub, name] as const] : [];
    }),
  );
  const unblock = (pk: Pubkey) => {
    setPubkeyBlocked(pk, false);
    setStatus(t("unblocked"));
  };
  return (
    <AppScreen route={BLOCKED_ROUTE}>
      {blocked.length === 0 ? (
        <EmptyState
          icon="Ban"
          title={t("blockedEmpty")}
          description={t("blockedIntro")}
        />
      ) : (
        <>
          <Section grouped>
            {blocked.map((pk) => {
              const npub = encodeNpub(pk);
              const meta = profiles.metadataByNpub[npub];
              const name =
                nameByNpub.get(npub) ??
                (meta ? getBestNostrName(meta) : null) ??
                formatShortNpub(npub);
              return (
                <ListRow
                  key={pk}
                  title={name}
                  leading={
                    <Avatar
                      name={name}
                      uri={profiles.pictureByNpub[npub] ?? undefined}
                    />
                  }
                  testID={`blocked-${pk}`}
                  trailing={
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => unblock(pk)}
                    >
                      {t("unblock")}
                    </Button>
                  }
                />
              );
            })}
          </Section>
          <Text variant="caption" color="$colorMuted" paddingHorizontal="$md">
            {t("blockedIntro")}
          </Text>
        </>
      )}
    </AppScreen>
  );
}
