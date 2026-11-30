import {
  encodeNpub,
  SharedListing,
  type Listing,
  type Pubkey,
} from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  ContactId,
  listingKey,
  type ListingId,
  type MessageId,
} from "@linky-fit/linksync";
import {
  Avatar,
  Button,
  EmptyState,
  Icon,
  ListRow,
  Pill,
  Pressable,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";
import React from "react";
import {
  useContacts,
  useNpubMessageContactInfo,
} from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { buildUnknownContactId } from "@linky-fit/linky-core/lib/contactIdentity";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { useDisplayAmounts, useTranslation } from "../app/hooks/shell";
import {
  useHiddenListingKeys,
  usePinnedListingKeys,
  useSetListingHidden,
  useSetListingPaused,
  useSetListingPinned,
} from "@linky-fit/linky-core/react/collaboration/useListingMarks";
import { useListingRecords } from "@linky-fit/linky-core/react/useLinksync";
import {
  useAttachListingToChat,
  useSharedListingOfMessage,
} from "@linky-fit/linky-core/react/collaboration/useSharedListing";
import {
  formatListingPrice,
  listingOfRecord,
  listingPriceFollowsDisplayUnit,
} from "@linky-fit/linky-core/lib/listings";
import {
  listingAudienceLabel,
  listingAudienceOfRecord,
  type ListingAudience,
} from "@linky-fit/linky-core/lib/listingAudience";
import {
  useAllPeerListings,
  type PeerListing,
} from "@linky-fit/linky-core/react/collaboration/useCollaboration";
import { useStrangerProfile } from "@linky-fit/linky-core/react/profile/useStrangerProfile";
import { blockListAtom } from "@linky-fit/linky-core/state/contacts/blockList";
import { contactGroupsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { ListingImage } from "../components/ListingImage";
import { UnitCyclePressable } from "../components/UnitCyclePressable";
import { navigateTo } from "../hooks/useRouting";
import { isDeletedContact } from "@linky-fit/linky-core/utils/contactName";
import { firstName } from "@linky-fit/linky-core/utils/formatting";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";

interface ListingDetailPageProps {
  author: Pubkey;
  listingId: string;
  /** The message whose copy of the listing to show, instead of the live one. */
  messageId: MessageId | null;
}

const openChat = (id: string) => navigateTo({ route: "chat", id });

const asContactId = (id: unknown): ContactId | null => {
  const result = ContactId.fromUnknown(id);
  return result.ok ? result.value : null;
};

/** The author's live listing: the own row with who sees it, or what reaches the user from the author or through contacts. */
const useLiveListing = (
  author: Pubkey,
  listingId: string,
  isOwn: boolean,
): {
  listing: Listing;
  audience: ListingAudience | null;
  /** The own row, which the user can pause or resume; null for someone else's listing. */
  own: { id: ListingId; paused: boolean } | null;
  via: PeerListing["via"];
} | null => {
  const records = useListingRecords();
  const entries = useAllPeerListings();
  return React.useMemo(() => {
    if (isOwn) {
      const record = records.find((candidate) => candidate.id === listingId);
      const listing = record ? listingOfRecord(record) : null;
      return record && listing
        ? {
            listing,
            audience: listingAudienceOfRecord(record),
            own: { id: record.id, paused: record.pausedAtSec !== null },
            via: [],
          }
        : null;
    }
    const entry = entries.find(
      (candidate) =>
        candidate.author === author && candidate.listing.id === listingId,
    );
    return entry
      ? { listing: entry.listing, audience: null, own: null, via: entry.via }
      : null;
  }, [author, entries, isOwn, listingId, records]);
};

/** The author's avatar with their first name under it, beside the title; opens the contact when there is one. */
function ListingAuthor({
  label,
  name,
  onPress,
  pictureUrl,
}: {
  label: string;
  name: string;
  onPress: (() => void) | undefined;
  pictureUrl: string | null | undefined;
}): React.ReactElement {
  const content = (
    <>
      <Avatar name={name} uri={pictureUrl ?? undefined} size="md" />
      <Text
        variant="caption"
        color="$colorSubtle"
        numberOfLines={1}
        textAlign="center"
        alignSelf="stretch"
      >
        {label}
      </Text>
    </>
  );
  const frame = {
    flexDirection: "column",
    alignItems: "center",
    gap: "$xxs",
    width: "$row",
    flexShrink: 0,
    testID: "listing-author",
  } as const;
  return onPress ? (
    <Pressable onPress={onPress} aria-label={name} {...frame}>
      {content}
    </Pressable>
  ) : (
    <Stack {...frame}>{content}</Stack>
  );
}

/** One listing with its photo, price, description and author, and what the user can do with it. */
export function ListingDetailPage({
  author,
  listingId,
  messageId,
}: ListingDetailPageProps): React.ReactElement {
  const { lang, t } = useTranslation();
  const { displayCurrency, fiatRates } = useDisplayAmounts();
  const ownPubkey = useAtomValue(currentPubkeyAtom);
  const ownProfile = useEffectiveProfile();
  const isOwn = author === ownPubkey;
  const liveEntry = useLiveListing(author, listingId, isOwn);
  const live = liveEntry?.listing ?? null;
  const own = liveEntry?.own ?? null;
  const via = messageId ? [] : (liveEntry?.via ?? []);
  const snapshot = useSharedListingOfMessage(messageId);
  const snapshotMatchesRoute =
    snapshot?.author === author && snapshot.listing.id === listingId;
  const shared = messageId
    ? snapshotMatchesRoute
      ? snapshot
      : null
    : live && new SharedListing({ author, listing: live });
  const authorNpub = encodeNpub(author);
  const contacts = useContacts();
  const contactsByNpub = React.useMemo(() => {
    const byNpub = new Map<string, (typeof contacts)[number]>();
    for (const candidate of contacts) {
      const npub = normalizeNpubIdentifier(candidate.npub ?? "");
      if (npub && !isDeletedContact(candidate)) byNpub.set(npub, candidate);
    }
    return byNpub;
  }, [contacts]);
  const contact = contactsByNpub.get(authorNpub) ?? null;
  const contactId = asContactId(contact?.id);
  const authorInfo = useNpubMessageContactInfo()(authorNpub);
  // Writing to an author who is not a contact keeps them an unknown sender until the user adds them.
  const blocked = useAtomValue(blockListAtom).includes(author);
  const unknownChatId = blocked ? null : buildUnknownContactId(author);
  const attachListingToChat = useAttachListingToChat(openChat);
  const setListingPinned = useSetListingPinned();
  const setListingPaused = useSetListingPaused();
  const pinned = usePinnedListingKeys().has(listingKey(author, listingId));
  const setListingHidden = useSetListingHidden();
  const hidden = useHiddenListingKeys().has(listingKey(author, listingId));
  const stranger = useStrangerProfile(
    authorNpub,
    !isOwn && contactId === null && !blocked,
  );
  const { groupCounts } = useAtomValue(contactGroupsAtom);

  if (!shared) {
    return <EmptyState icon="Package" title={t("listingNotFound")} />;
  }

  const { listing } = shared;
  const authorName = isOwn
    ? (ownProfile.effectiveProfileName ?? "")
    : (stranger?.name ?? authorInfo?.displayName ?? "");
  const authorPicture = isOwn
    ? ownProfile.effectiveProfilePicture
    : (stranger?.pictureUrl ?? authorInfo?.pictureUrl);
  // The list shows only the contacts a stranger's listing came through; here the author shows too, and the user may ask those contacts.
  const askVia = !isOwn && contactId === null && via.length > 0;

  return (
    <Stack gap="$lg">
      {listing.image ? (
        <ListingImage source={listing.image} label={listing.title} t={t} />
      ) : null}
      <Stack gap="$sm" alignItems="flex-start">
        <Pill
          size="sm"
          tone={listing.side === "offer" ? "accent" : "info"}
          label={t(
            listing.side === "offer" ? "listingSideOffer" : "listingSideWant",
          )}
        />
        <Row gap="$md" alignItems="flex-start" alignSelf="stretch">
          <Text variant="heading" role="heading" flex={1}>
            {listing.title}
          </Text>
          <ListingAuthor
            name={authorName}
            pictureUrl={authorPicture}
            label={isOwn ? t("nearbyYou") : firstName(authorName)}
            onPress={
              contactId && !isOwn
                ? () => navigateTo({ route: "contact", id: contactId })
                : undefined
            }
          />
        </Row>
        <UnitCyclePressable
          alignSelf="flex-start"
          cycles={listingPriceFollowsDisplayUnit(listing)}
        >
          <Row gap="$sm" alignItems="baseline" flexWrap="wrap">
            <Text variant="title" bold testID="listing-price">
              {formatListingPrice(
                listing,
                { displayCurrency, fiatRates, lang },
                t,
              )}
            </Text>
            <Text color="$colorMuted">{listing.unit}</Text>
          </Row>
        </UnitCyclePressable>
        {isOwn && liveEntry ? (
          <Row gap="$xs" alignItems="center" testID="listing-audience">
            <Icon name="Eye" size="sm" color="$colorMuted" />
            <Text variant="caption" color="$colorMuted">
              {listingAudienceLabel(liveEntry.audience, t, groupCounts)}
            </Text>
          </Row>
        ) : null}
        {own?.paused ? (
          <Row gap="$xs" alignItems="center" testID="listing-paused">
            <Icon name="Pause" size="sm" color="$colorMuted" />
            <Text variant="caption" color="$colorMuted">
              {t("listingPausedHint")}
            </Text>
          </Row>
        ) : null}
      </Stack>
      {listing.description ? (
        <Text
          whiteSpace="pre-wrap"
          wordWrap="break-word"
          testID="listing-description"
        >
          {listing.description}
        </Text>
      ) : null}
      <Stack gap="$sm">
        {isOwn ? (
          live && own ? (
            <>
              <Button
                icon="Pencil"
                onPress={() =>
                  navigateTo({ route: "listingEdit", id: listingId })
                }
                testID="listing-edit"
              >
                {t("edit")}
              </Button>
              <Button
                variant="ghost"
                icon={own.paused ? "Play" : "Pause"}
                onPress={() => void setListingPaused(own.id, !own.paused)}
                testID={own.paused ? "listing-resume" : "listing-pause"}
              >
                {t(own.paused ? "listingResume" : "listingPause")}
              </Button>
            </>
          ) : null
        ) : (
          <>
            {contactId && !blocked ? (
              <Button
                icon="Reply"
                onPress={() => attachListingToChat(contactId, shared)}
                testID="listing-reply"
              >
                {t("listingReply")}
              </Button>
            ) : unknownChatId ? (
              <Button
                icon="MessageCircle"
                onPress={() => attachListingToChat(unknownChatId, shared)}
                testID="listing-contact-author"
              >
                {t("listingContactAuthor")}
              </Button>
            ) : null}
            {hidden ? null : (
              <Button
                variant="ghost"
                icon={pinned ? "PinOff" : "Pin"}
                onPress={() =>
                  void setListingPinned(author, listingId, !pinned)
                }
                testID={pinned ? "listing-unpin" : "listing-pin"}
              >
                {t(pinned ? "listingUnpin" : "listingPin")}
              </Button>
            )}
            <Button
              variant="ghost"
              icon={hidden ? "Eye" : "EyeOff"}
              onPress={() => void setListingHidden(author, listingId, !hidden)}
              testID={hidden ? "listing-show" : "listing-hide"}
            >
              {t(hidden ? "listingShow" : "listingHide")}
            </Button>
            {askVia ? (
              <Stack gap="$xs" paddingTop="$sm" testID="listing-via-contacts">
                <Text variant="caption" color="$colorMuted">
                  {t("listingViaLead")}
                </Text>
                {via.map((source) => {
                  const viaContactId = asContactId(
                    contactsByNpub.get(encodeNpub(source.pubkey))?.id,
                  );
                  return viaContactId ? (
                    <ListRow
                      key={source.pubkey}
                      leading={
                        <Avatar
                          name={source.name}
                          uri={source.pictureUrl ?? undefined}
                          size="sm"
                        />
                      }
                      title={source.name}
                      trailing={
                        <Icon name="Reply" size="sm" color="$colorMuted" />
                      }
                      chevron={false}
                      onPress={() => attachListingToChat(viaContactId, shared)}
                      testID="listing-ask-via"
                    />
                  ) : null;
                })}
              </Stack>
            ) : null}
          </>
        )}
      </Stack>
    </Stack>
  );
}
