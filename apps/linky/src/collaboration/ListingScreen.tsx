import {
  SafetyButton,
  ReportWarning,
  ListingReportButton,
} from "../contacts/Moderation";
import {
  encodeNpub,
  parseSharedListingMessage,
  SharedListing,
  type Listing,
  type Pubkey,
} from "@linky-fit/linkstr";
import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { buildUnknownContactId } from "@linky-fit/linky-core/lib/contactIdentity";
import {
  listingAudienceLabel,
  listingAudienceOfRecord,
  type ListingAudience,
} from "@linky-fit/linky-core/lib/listingAudience";
import {
  formatListingPrice,
  listingOfRecord,
  listingPriceFollowsDisplayUnit,
} from "@linky-fit/linky-core/lib/listings";
import {
  useAllPeerListings,
  type PeerListing,
} from "@linky-fit/linky-core/react/collaboration/useCollaboration";
import {
  useHiddenListingKeys,
  usePinnedListingKeys,
  useSetListingHidden,
  useSetListingPaused,
  useSetListingPinned,
} from "@linky-fit/linky-core/react/collaboration/useListingMarks";
import { useAttachListingToChat } from "@linky-fit/linky-core/react/collaboration/useSharedListing";
import {
  useContacts,
  useNpubMessageContactInfo,
} from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { useStrangerProfile } from "@linky-fit/linky-core/react/profile/useStrangerProfile";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { blockListAtom } from "@linky-fit/linky-core/state/contacts/blockList";
import { unknownNamesAtom } from "@linky-fit/linky-core/state/contacts/chatContacts";
import { listingRecordsAtom } from "@linky-fit/linky-core/state/contacts/listingRows";
import { peerListingsStoredReadAtom } from "@linky-fit/linky-core/state/contacts/listings";
import { contactGroupsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import {
  localMessagesAtom,
  messageRowsAtom,
} from "@linky-fit/linky-core/state/messages/readModel";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { isDeletedContact } from "@linky-fit/linky-core/utils/contactName";
import { firstName } from "@linky-fit/linky-core/utils/formatting";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { sleep } from "@linky-fit/linky-core/utils/time";
import {
  ContactId,
  listingKey,
  MessageId,
  type ListingId,
} from "@linky-fit/linksync";
import {
  Avatar,
  Button,
  EmptyState,
  Icon,
  ListRow,
  LoadingState,
  Pill,
  Pressable,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { useCallback, useMemo, type ReactNode } from "react";
import { AppScreen } from "../navigation/AppScreen";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { useNavigate, useRoute, useRouteItem } from "../navigation/navigate";
import { paramId, routePath, type ListingRef } from "../navigation/routes";
import { UnitCyclePressable } from "../wallet/DisplayAmount";
import { useSingleFlight } from "../wallet/useSingleFlight";
import { ListingImage } from "./ListingImage";

/** A toggle stays settled this long, so the second tap of a double tap does not flip it back. */
const TOGGLE_SETTLE_MS = 500;

const asContactId = (id: unknown): ContactId | null => {
  const result = ContactId.fromUnknown(id);
  return result.ok ? result.value : null;
};

const refOf = ({ author, listingId }: ListingRef): ListingRef => ({
  author,
  listingId,
});
const sharedRefOf = ({ author, listing }: SharedListing): ListingRef => ({
  author,
  listingId: listing.id,
});

/** Every listing a listing screen may name: the user's own and what reaches them; null while either is still loading. */
const useListingRefs = (): ReadonlyArray<ListingRef> | null => {
  const ownPubkey = useAtomValue(currentPubkeyAtom);
  const records = useAtomValue(listingRecordsAtom);
  const peersRead = useAtomValue(peerListingsStoredReadAtom);
  const entries = useAllPeerListings();
  return useMemo(() => {
    if (records === null || !peersRead) return null;
    return [
      ...(ownPubkey
        ? records.map((record) => ({
            author: ownPubkey,
            listingId: record.id,
          }))
        : []),
      ...entries.map(({ author, listing }) => ({
        author,
        listingId: listing.id,
      })),
    ];
  }, [entries, ownPubkey, peersRead, records]);
};

/** The messages that carry a listing copy, by id; null until the messages were read. */
const useSharedListingMessages = (): ReadonlyArray<{
  readonly id: MessageId;
  readonly chatId: string;
  readonly shared: SharedListing;
}> | null => {
  const loaded = useAtomValue(messageRowsAtom) !== null;
  const messages = useAtomValue(localMessagesAtom);
  return useMemo(() => {
    if (!loaded) return null;
    return messages.flatMap((message) => {
      const id = MessageId.fromUnknown(message.id);
      const parsed = parseSharedListingMessage(message.content);
      return id.ok && parsed
        ? [{ id: id.value, chatId: message.contactId, shared: parsed.shared }]
        : [];
    });
  }, [loaded, messages]);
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
  const records = useAtomValue(listingRecordsAtom);
  const entries = useAllPeerListings();
  return useMemo(() => {
    if (isOwn) {
      const record = records?.find((candidate) => candidate.id === listingId);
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
  readonly label: string;
  readonly name: string;
  readonly onPress: (() => void) | undefined;
  readonly pictureUrl: string | null | undefined;
}) {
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

/** Runs a toggle once per tap and keeps it settled a moment, so a double tap acts once. */
const useToggle = (action: () => Promise<void>) =>
  useSingleFlight(
    useCallback(async () => {
      await action();
      await sleep(TOGGLE_SETTLE_MS);
    }, [action]),
  );

/** One listing with its photo, price, description and author, and what the user can do with it; `copy` is the one a message holds. */
function ListingDetail({
  author,
  listingId,
  copy,
}: {
  readonly author: Pubkey;
  readonly listingId: string;
  readonly copy: SharedListing | null;
}) {
  const { lang, t } = useTranslation();
  const { push } = useNavigate();
  const { displayCurrency, fiatRates } = useDisplayAmounts();
  const ownPubkey = useAtomValue(currentPubkeyAtom);
  const ownProfile = useEffectiveProfile();
  const isOwn = author === ownPubkey;
  const liveEntry = useLiveListing(author, listingId, isOwn);
  const live = liveEntry?.listing ?? null;
  const own = liveEntry?.own ?? null;
  const via = copy ? [] : (liveEntry?.via ?? []);
  const shared = copy ?? (live && new SharedListing({ author, listing: live }));
  const authorNpub = encodeNpub(author);
  const contacts = useContacts();
  const contactsByNpub = useMemo(() => {
    const byNpub = new Map<string, (typeof contacts)[number]>();
    for (const candidate of contacts) {
      const npub = normalizeNpubIdentifier(candidate.npub ?? "");
      if (npub && !isDeletedContact(candidate)) byNpub.set(npub, candidate);
    }
    return byNpub;
  }, [contacts]);
  const contactId = asContactId(contactsByNpub.get(authorNpub)?.id);
  const authorInfo = useNpubMessageContactInfo()(authorNpub);
  // Writing to an author who is not a contact keeps them an unknown sender until the user adds them.
  const blocked = useAtomValue(blockListAtom).includes(author);
  const unknownChatId = blocked ? null : buildUnknownContactId(author);
  const setListingPinned = useSetListingPinned();
  const setListingPaused = useSetListingPaused();
  const setListingHidden = useSetListingHidden();
  const pinned = usePinnedListingKeys().has(listingKey(author, listingId));
  const hidden = useHiddenListingKeys().has(listingKey(author, listingId));
  const stranger = useStrangerProfile(
    authorNpub,
    !isOwn && contactId === null && !blocked,
  );
  const { groupCounts } = useAtomValue(contactGroupsAtom);
  const setUnknownNames = useAtomSet(unknownNamesAtom);
  const strangerName = stranger?.name ?? null;
  const attachListingToChat = useAttachListingToChat(
    useCallback(
      (chatId: string) => {
        // A conversation with no messages yet is known only as a peer the user opened.
        if (chatId === unknownChatId)
          setUnknownNames((names) =>
            authorNpub in names
              ? names
              : { ...names, [authorNpub]: strangerName },
          );
        push({ kind: "chat", id: chatId });
      },
      [authorNpub, push, setUnknownNames, strangerName, unknownChatId],
    ),
  );
  const pin = useToggle(
    useCallback(async () => {
      await setListingPinned(author, listingId, !pinned);
    }, [author, listingId, pinned, setListingPinned]),
  );
  const hide = useToggle(
    useCallback(async () => {
      await setListingHidden(author, listingId, !hidden);
    }, [author, hidden, listingId, setListingHidden]),
  );
  const pause = useToggle(
    useCallback(async () => {
      if (own) await setListingPaused(own.id, !own.paused);
    }, [own, setListingPaused]),
  );

  if (!shared || blocked) {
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
    <Stack gap="$lg" width="100%" maxWidth="$contentWidth" alignSelf="center">
      {!isOwn ? (
        <>
          <ReportWarning peer={author} listingId={listingId} />
          <ReportWarning peer={author} />
        </>
      ) : null}
      {listing.image ? (
        <ListingImage source={listing.image} label={listing.title} />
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
                ? () => push({ kind: "contact", id: contactId })
                : undefined
            }
          />
        </Row>
        <Row maxWidth="100%">
          <UnitCyclePressable cycles={listingPriceFollowsDisplayUnit(listing)}>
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
        </Row>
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
        <Text userSelect="text" testID="listing-description">
          {listing.description}
        </Text>
      ) : null}
      <Stack gap="$sm">
        {isOwn ? (
          live && own ? (
            <>
              <Button
                icon="Pencil"
                onPress={() => push({ kind: "listingEdit", id: own.id })}
                testID="listing-edit"
              >
                {t("edit")}
              </Button>
              <Button
                variant="ghost"
                icon={own.paused ? "Play" : "Pause"}
                onPress={() => void pause.run()}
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
                onPress={() => void pin.run()}
                testID={pinned ? "listing-unpin" : "listing-pin"}
              >
                {t(pinned ? "listingUnpin" : "listingPin")}
              </Button>
            )}
            <Button
              variant="ghost"
              icon={hidden ? "Eye" : "EyeOff"}
              onPress={() => void hide.run()}
              testID={hidden ? "listing-show" : "listing-hide"}
            >
              {t(hidden ? "listingShow" : "listingHide")}
            </Button>
            <ListingReportButton author={author} listingId={listingId} />
            <SafetyButton peer={author} label={t("reportAuthor")} />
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

function Resolved({
  loading,
  children,
}: {
  readonly loading: boolean;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  return loading ? <LoadingState label={t("loading")} /> : children;
}

/** Someone's listing, or the user's own, as it is now. */
export function ListingScreen() {
  const { t } = useTranslation();
  const route = useRoute("listing");
  const item = useRouteItem("listing", "id", useListingRefs(), refOf);
  if (route === null)
    return <Redirect href={routePath({ kind: "listings" })} />;
  return (
    <AppScreen route={route}>
      <Resolved loading={item._tag === "Loading"}>
        {item._tag === "Found" ? (
          <ListingDetail
            author={item.value.author}
            listingId={item.value.listingId}
            copy={null}
          />
        ) : (
          <EmptyState icon="Package" title={t("listingNotFound")} />
        )}
      </Resolved>
    </AppScreen>
  );
}

/** The copy of a listing one message holds, as it was sent. */
export function SharedListingScreen() {
  const { t } = useTranslation();
  const route = useRoute("sharedListing");
  const message = useRouteItem(
    "sharedListing",
    "messageId",
    useSharedListingMessages(),
    ({ id }) => id,
  );
  const shared = message._tag === "Found" ? message.value.shared : null;
  const chatId = message._tag === "Found" ? message.value.chatId : null;
  const salt = useAtomValue(deviceSaltAtom);
  const listing = useRouteItem(
    "sharedListing",
    "id",
    useMemo(
      () => (message._tag === "Loading" ? null : shared ? [shared] : []),
      [message._tag, shared],
    ),
    sharedRefOf,
  );
  if (route === null)
    return <Redirect href={routePath({ kind: "listings" })} />;
  return (
    <AppScreen
      route={route}
      up={
        chatId === null
          ? undefined
          : { kind: "chat", id: paramId("chat", "id", chatId, salt) }
      }
    >
      <Resolved loading={listing._tag === "Loading"}>
        {listing._tag === "Found" ? (
          <ListingDetail
            author={listing.value.author}
            listingId={listing.value.listing.id}
            copy={listing.value}
          />
        ) : (
          <EmptyState icon="Package" title={t("listingNotFound")} />
        )}
      </Resolved>
    </AppScreen>
  );
}
