import { encodeNpub } from "@linky-fit/linkstr";
import {
  Chip,
  EmptyState,
  IconButton,
  NearbyAvatar,
  type NearbyBadge,
  NearbyRow,
  Row,
  ScrollList,
  ScrollView,
  Section,
  Stack,
  TextField,
  useMedia,
  keepInputFocus,
} from "@linky-fit/ui";
import type { FC } from "react";
import React from "react";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import {
  useBeacon,
  useBeaconSupport,
  useNearbyContacts,
} from "../app/hooks/useBeacon";
import { useContactRows } from "@linky-fit/linky-core/react/useLinksync";
import type { ContactRowLike } from "@linky-fit/linky-core/types/appTypes";
import { navigateTo } from "../hooks/useRouting";
import type { Translate } from "@linky-fit/linky-core/i18n/index";
import {
  firstName,
  formatShortNpub,
} from "@linky-fit/linky-core/utils/formatting";

interface ContactsPageProps {
  activeGroup: string | null;
  contactsSearch: string;
  contactsSearchInputRef: React.RefObject<HTMLInputElement | null>;
  conversationsLabel: string;
  filterOpen: boolean;
  filterOptions: Array<{ count: number; label: string; value: string }>;
  onboardingContent?: React.ReactNode;
  otherContactsLabel: string;
  renderContactCard: (contact: ContactRowLike) => React.ReactNode;
  /** Shown instead of the empty list: the profile a search names that no contact matches. */
  searchPeer?: React.ReactNode;
  setActiveGroup: (value: string | null) => void;
  setContactsSearch: (value: string) => void;
  showGroupFilter: boolean;
  t: Translate;
  visibleContacts: {
    conversations: ContactRowLike[];
    others: ContactRowLike[];
    pinned: ContactRowLike[];
    proxyPayments: ContactRowLike[];
  };
}

const TRADE_BADGES = {
  buy: { key: "beaconTradeBuy", tone: "accent" },
  sell: { key: "beaconTradeSell", tone: "info" },
} as const;

/** The user (while their own trade is published) and nearby contacts, trades first. */
function NearbyContactsSection({ t }: { t: Translate }) {
  const { enabled, status, trade } = useBeacon();
  const ownTrade = enabled && status.running ? trade : "none";
  const nearby = useNearbyContacts();
  const contactRows = useContactRows();
  const { effectiveProfileName, effectiveProfilePicture } =
    useEffectiveProfile();
  const nostrPictureByNpub = useNostrPictureByNpub();

  if (nearby.length === 0 && ownTrade === "none") return null;

  const badge = (state: "nearby" | "buy" | "sell"): NearbyBadge | undefined =>
    state === "nearby"
      ? undefined
      : { label: t(TRADE_BADGES[state].key), tone: TRADE_BADGES[state].tone };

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
            onPress={() => navigateTo({ route: "cash" })}
          />
        )}
        {nearby.map(({ pubkey, contactId, state }) => {
          const npub = encodeNpub(pubkey);
          const row = contactRows.find(({ id }) => id === contactId);
          const name = row?.name ?? formatShortNpub(npub);
          return (
            <NearbyAvatar
              key={pubkey}
              name={name}
              imageUrl={nostrPictureByNpub[npub] ?? undefined}
              label={firstName(name)}
              badge={badge(state)}
              onPress={() => navigateTo({ route: "chat", id: contactId })}
            />
          );
        })}
      </NearbyRow>
    </Section>
  );
}

/** The search and group the closed filter still applies, each removable. */
function AppliedFilters({
  activeGroup,
  contactsSearch,
  filterOptions,
  setActiveGroup,
  setContactsSearch,
  t,
}: Pick<
  ContactsPageProps,
  | "activeGroup"
  | "contactsSearch"
  | "filterOptions"
  | "setActiveGroup"
  | "setContactsSearch"
  | "t"
>) {
  const search = contactsSearch.trim();
  if (!search && activeGroup === null) return null;
  const groupLabel =
    filterOptions.find((option) => option.value === activeGroup)?.label ??
    activeGroup;
  return (
    <Row gap="$sm" flexWrap="wrap" paddingVertical="$xs">
      {search ? (
        <Chip
          label={`“${search}”`}
          selected
          removable
          accessibilityLabel={t("contactsSearchClear")}
          onPress={() => setContactsSearch("")}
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

export const ContactsPage: FC<ContactsPageProps> = React.memo(
  ({
    activeGroup,
    contactsSearch,
    contactsSearchInputRef,
    conversationsLabel,
    filterOpen,
    filterOptions,
    onboardingContent,
    otherContactsLabel,
    renderContactCard,
    searchPeer,
    setActiveGroup,
    setContactsSearch,
    showGroupFilter,
    t,
    visibleContacts,
  }) => {
    const { wide } = useMedia();
    const beaconSupported = useBeaconSupport();
    const ContactList = wide ? ScrollList : Stack;
    const totalVisible =
      visibleContacts.pinned.length +
      visibleContacts.proxyPayments.length +
      visibleContacts.conversations.length +
      visibleContacts.others.length;
    const hasAnyContacts = totalVisible > 0;
    const renderSection = (title: string, contacts: ContactRowLike[]) =>
      contacts.length > 0 ? (
        <Section title={title}>
          <Stack gap="$xs">{contacts.map(renderContactCard)}</Stack>
        </Section>
      ) : null;

    return (
      <>
        {onboardingContent}
        {filterOpen ? null : (
          <AppliedFilters
            activeGroup={activeGroup}
            contactsSearch={contactsSearch}
            filterOptions={filterOptions}
            setActiveGroup={setActiveGroup}
            setContactsSearch={setContactsSearch}
            t={t}
          />
        )}
        {filterOpen && (
          <Stack
            position="sticky"
            top="$none"
            zIndex="$sticky"
            gap="$sm"
            paddingVertical="$xs"
            backgroundColor="$background"
          >
            <TextField
              ref={(node) => {
                contactsSearchInputRef.current =
                  node instanceof HTMLInputElement ? node : null;
              }}
              label={t("contactsSearchPlaceholder")}
              hideLabel
              placeholder={t("contactsSearchPlaceholder")}
              value={contactsSearch}
              onChange={(event) => setContactsSearch(event.target.value)}
              autoComplete="off"
              enterKeyHint="search"
              trailing={
                contactsSearch.trim() ? (
                  <IconButton
                    icon="X"
                    size="sm"
                    fullTouchTarget
                    variant="secondary"
                    accessibilityLabel={t("contactsSearchClear")}
                    onMouseDown={keepInputFocus}
                    onPress={() => {
                      setContactsSearch("");
                      requestAnimationFrame(() => {
                        contactsSearchInputRef.current?.focus();
                      });
                    }}
                  />
                ) : null
              }
            />

            {showGroupFilter && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                role="navigation"
                aria-label={t("group")}
              >
                <Row gap="$sm" paddingVertical="$xs">
                  {filterOptions.map((option) => (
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
            )}
          </Stack>
        )}

        <ContactList flex={wide ? 1 : undefined}>
          <Stack gap="$xs">
            {beaconSupported ? <NearbyContactsSection t={t} /> : null}
            {!hasAnyContacts ? (
              (searchPeer ?? <EmptyState title={t("noContactsYet")} />)
            ) : (
              <>
                {visibleContacts.pinned.length > 0 && (
                  <Stack gap="$xs">
                    {visibleContacts.pinned.map(renderContactCard)}
                  </Stack>
                )}
                {renderSection(
                  t("proxyPayments"),
                  visibleContacts.proxyPayments,
                )}
                {renderSection(
                  conversationsLabel,
                  visibleContacts.conversations,
                )}
                {renderSection(otherContactsLabel, visibleContacts.others)}
              </>
            )}
          </Stack>
        </ContactList>
      </>
    );
  },
);
