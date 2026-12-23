import { useWarningReporters } from "@linky-fit/linky-core/react/contacts/useReports";
import type { Listing } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import type { I18nKey, Translate } from "@linky-fit/linky-core/i18n/index";
import {
  listingAudienceLabel,
  listingAudienceOfRecord,
} from "@linky-fit/linky-core/lib/listingAudience";
import {
  formatListingPrice,
  listingOfRecord,
} from "@linky-fit/linky-core/lib/listings";
import {
  usePeerListings,
  type PeerListing,
} from "@linky-fit/linky-core/react/collaboration/useCollaboration";
import {
  useSetListingHidden,
  useSetListingPaused,
  useSetListingPinned,
} from "@linky-fit/linky-core/react/collaboration/useListingMarks";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useListingRecords } from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { listingRecordsAtom } from "@linky-fit/linky-core/state/contacts/listingRows";
import { peerListingsStoredReadAtom } from "@linky-fit/linky-core/state/contacts/listings";
import {
  contactGroupsAtom,
  contactsLoadedAtom,
} from "@linky-fit/linky-core/state/contacts/readModel";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import type { DisplayAmountOptions } from "@linky-fit/linky-core/utils/displayAmounts";
import type { ListingId } from "@linky-fit/linksync";
import {
  Avatar,
  AvatarGroup,
  EmptyState,
  FloatingActionButton,
  floatingActionButtonClearance,
  Icon,
  ListRow,
  LoadingState,
  Row,
  Stack,
  SwipeRow,
  Text,
  VirtualList,
  type IconName,
  type SwipeAction,
} from "@linky-fit/ui";
import { memo, useCallback, useMemo, useState, type ReactElement } from "react";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate } from "../navigation/navigate";
import { ListingThumbnail } from "./ListingImage";

const ROUTE = { kind: "listings" } as const;

/** Where a row of someone else's listing is listed, which decides what swiping it does. */
type PeerListingPlace = "pinned" | "listed" | "hidden";

interface OwnListing {
  readonly id: ListingId;
  readonly listing: Listing;
  readonly description: string;
  readonly paused: boolean;
}

type Item =
  | { readonly kind: "heading"; readonly key: string; readonly title: string }
  | {
      readonly kind: "fold";
      readonly key: string;
      readonly icon: IconName;
      readonly title: string;
      readonly count: number;
      readonly open: boolean;
      readonly toggle: () => void;
      readonly testID: string;
    }
  | {
      readonly kind: "peer";
      readonly key: string;
      readonly entry: PeerListing;
      readonly place: PeerListingPlace;
    }
  | { readonly kind: "own"; readonly key: string; readonly own: OwnListing };

const keyOf = (item: Item) => item.key;

function Price({ children }: { readonly children: string }) {
  return (
    <Text
      variant="label"
      bold
      numberOfLines={1}
      flexShrink={1}
      textAlign="right"
    >
      {children}
    </Text>
  );
}

/** A row's second line: whose it is, or "via" and the contacts it came through, as avatars only, then the unit; names are on the detail. */
function ListingByline({
  prefix,
  people,
  unit,
  testID,
}: {
  readonly prefix?: string | undefined;
  readonly people: ReadonlyArray<{ name: string; uri: string | undefined }>;
  readonly unit: string;
  readonly testID: string;
}) {
  const [only] = people;
  return (
    <Row gap="$xs" alignItems="center" minWidth={0} testID={testID}>
      {prefix ? (
        <Text variant="caption" color="$colorMuted" flexShrink={0}>
          {prefix}
        </Text>
      ) : null}
      {people.length === 1 && only ? (
        <Avatar name={only.name} uri={only.uri} size="xs" />
      ) : (
        <AvatarGroup people={people} size="xs" max={4} />
      )}
      <Text
        variant="caption"
        color="$colorMuted"
        numberOfLines={1}
        flex={1}
        minWidth={0}
      >
        {unit}
      </Text>
    </Row>
  );
}

/** Swiping left hides a listing; swiping right pins it, unpins it or shows a hidden one again. */
const usePeerListingSwipes = (
  { author, listing }: PeerListing,
  place: PeerListingPlace,
  t: Translate,
): { swipeLeft?: SwipeAction; swipeRight: SwipeAction } => {
  const setHidden = useSetListingHidden();
  const setPinned = useSetListingPinned();
  const hide: SwipeAction = {
    icon: "EyeOff",
    label: t("listingSwipeHide"),
    tone: "neutral",
    onTrigger: () => void setHidden(author, listing.id, true),
  };
  switch (place) {
    case "pinned":
      return {
        swipeLeft: hide,
        swipeRight: {
          icon: "PinOff",
          label: t("listingSwipeUnpin"),
          tone: "accent",
          onTrigger: () => void setPinned(author, listing.id, false),
        },
      };
    case "listed":
      return {
        swipeLeft: hide,
        swipeRight: {
          icon: "Pin",
          label: t("listingSwipePin"),
          tone: "accent",
          onTrigger: () => void setPinned(author, listing.id, true),
        },
      };
    case "hidden":
      return {
        swipeRight: {
          icon: "Eye",
          label: t("listingSwipeShow"),
          tone: "accent",
          onTrigger: () => void setHidden(author, listing.id, false),
        },
      };
  }
};

const PeerListingRow = memo(function PeerListingRow({
  entry,
  place,
  display,
}: {
  readonly entry: PeerListing;
  readonly place: PeerListingPlace;
  readonly display: DisplayAmountOptions;
}) {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const { author, listing, seller, via } = entry;
  const reported = useWarningReporters({ author, listingId: listing.id });
  const swipes = usePeerListingSwipes(entry, place, t);
  return (
    <SwipeRow {...swipes} testID={`peer-listing-swipe-${place}`}>
      <ListRow
        leading={
          <ListingThumbnail
            source={listing.image ?? null}
            label={listing.title}
          />
        }
        title={
          reported ? (
            <Stack>
              <Text numberOfLines={1} variant="label">
                {listing.title}
              </Text>
              <Text variant="caption" color="$warningText">
                {t("reportedListing")}
              </Text>
            </Stack>
          ) : (
            listing.title
          )
        }
        description={
          seller ? (
            <ListingByline
              people={[
                { name: seller.name, uri: seller.pictureUrl ?? undefined },
              ]}
              unit={listing.unit}
              testID="listing-seller"
            />
          ) : (
            <ListingByline
              people={via.map(({ name, pictureUrl }) => ({
                name,
                uri: pictureUrl ?? undefined,
              }))}
              prefix={t("listingVia")}
              unit={listing.unit}
              testID="listing-via"
            />
          )
        }
        trailing={<Price>{formatListingPrice(listing, display, t)}</Price>}
        onPress={() =>
          push({ kind: "listing", id: { author, listingId: listing.id } })
        }
        testID="peer-listing"
      />
    </SwipeRow>
  );
});

/** One of the user's own listings: swiping left pauses it, swiping right resumes a paused one. */
const OwnListingRow = memo(function OwnListingRow({
  own: { id, listing, description, paused },
  display,
}: {
  readonly own: OwnListing;
  readonly display: DisplayAmountOptions;
}) {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const ownPubkey = useAtomValue(currentPubkeyAtom);
  const setPaused = useSetListingPaused();
  const swipes: { swipeLeft?: SwipeAction; swipeRight?: SwipeAction } = paused
    ? {
        swipeRight: {
          icon: "Play",
          label: t("listingResume"),
          tone: "accent",
          onTrigger: () => void setPaused(id, false),
        },
      }
    : {
        swipeLeft: {
          icon: "Pause",
          label: t("listingPause"),
          tone: "neutral",
          onTrigger: () => void setPaused(id, true),
        },
      };
  return (
    <SwipeRow
      {...swipes}
      testID={`own-listing-swipe-${paused ? "paused" : "active"}`}
    >
      <ListRow
        leading={
          <ListingThumbnail
            source={listing.image ?? null}
            label={listing.title}
          />
        }
        title={listing.title}
        description={description}
        trailing={<Price>{formatListingPrice(listing, display, t)}</Price>}
        onPress={() =>
          push(
            ownPubkey
              ? { kind: "listing", id: { author: ownPubkey, listingId: id } }
              : { kind: "listingEdit", id },
          )
        }
        testID="own-listing"
      />
    </SwipeRow>
  );
});

function Fold({ item }: { readonly item: Extract<Item, { kind: "fold" }> }) {
  return (
    <Stack paddingTop="$xl">
      <ListRow
        icon={item.icon}
        title={item.title}
        value={item.count}
        chevron={false}
        trailing={
          <Icon
            name={item.open ? "ChevronUp" : "ChevronDown"}
            size="sm"
            color="$colorMuted"
          />
        }
        expanded={item.open}
        onPress={item.toggle}
        testID={item.testID}
      />
    </Stack>
  );
}

/** The user's own listings, oldest first, with what the rows say about them. */
const useOwnListings = (t: Translate): ReadonlyArray<OwnListing> => {
  const records = useListingRecords();
  const { groupCounts } = useAtomValue(contactGroupsAtom);
  return useMemo(
    () =>
      [...records]
        .sort((left, right) => left.createdAtSec - right.createdAtSec)
        .flatMap((record) => {
          const listing = listingOfRecord(record);
          if (listing === null) return [];
          const side = t(
            listing.side === "offer" ? "listingSideOffer" : "listingSideWant",
          );
          const audience = listingAudienceLabel(
            listingAudienceOfRecord(record),
            t,
            groupCounts,
          );
          return [
            {
              id: record.id,
              listing,
              description: `${side} · ${audience}`,
              paused: record.pausedAtSec !== null,
            },
          ];
        }),
    [groupCounts, records, t],
  );
};

/** Whether the own listings, the contacts and their stored listings were all read once, so an empty list means there are none. */
const useListingsLoaded = (): boolean => {
  const ownRead = useAtomValue(listingRecordsAtom) !== null;
  const peersRead = useAtomValue(peerListingsStoredReadAtom);
  const contactsRead = useAtomValue(contactsLoadedAtom);
  return ownRead && peersRead && contactsRead;
};

/** Goods & services: others' listings by where they are listed, what the user shares, and the way to add more. */
export function ListingsScreen() {
  const { lang, t } = useTranslation();
  const { push } = useNavigate();
  const { displayCurrency, fiatRates } = useDisplayAmounts();
  const display = useMemo<DisplayAmountOptions>(
    () => ({ displayCurrency, fiatRates, lang }),
    [displayCurrency, fiatRates, lang],
  );
  const peers = usePeerListings();
  const mine = useOwnListings(t);
  const loaded = useListingsLoaded();
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const [pausedOpen, setPausedOpen] = useState(false);

  const items = useMemo(() => {
    const list: Item[] = [];
    const peerSection = (
      entries: ReadonlyArray<PeerListing>,
      place: PeerListingPlace,
      titleKey: I18nKey,
    ) => {
      if (entries.length === 0) return;
      list.push({ kind: "heading", key: titleKey, title: t(titleKey) });
      for (const entry of entries)
        list.push({
          kind: "peer",
          key: `${place}:${entry.author}:${entry.listing.id}`,
          entry,
          place,
        });
    };
    peerSection(peers.pinned, "pinned", "listingsPinned");
    peerSection(peers.offered, "listed", "listingsOffered");
    peerSection(peers.wanted, "listed", "listingsWanted");
    if (peers.hidden.length > 0) {
      list.push({
        kind: "fold",
        key: "hidden-fold",
        icon: "EyeOff",
        title: t("listingsHidden"),
        count: peers.hidden.length,
        open: hiddenOpen,
        toggle: () => setHiddenOpen((open) => !open),
        testID: "hidden-listings",
      });
      if (hiddenOpen)
        for (const entry of peers.hidden)
          list.push({
            kind: "peer",
            key: `hidden:${entry.author}:${entry.listing.id}`,
            entry,
            place: "hidden",
          });
    }
    const active = mine.filter(({ paused }) => !paused);
    const paused = mine.filter((own) => own.paused);
    if (active.length > 0) {
      list.push({ kind: "heading", key: "mine", title: t("listingsMine") });
      for (const own of active) list.push({ kind: "own", key: own.id, own });
    }
    if (paused.length > 0) {
      list.push({
        kind: "fold",
        key: "paused-fold",
        icon: "Pause",
        title: t("listingsPaused"),
        count: paused.length,
        open: pausedOpen,
        toggle: () => setPausedOpen((open) => !open),
        testID: "paused-listings",
      });
      if (pausedOpen)
        for (const own of paused) list.push({ kind: "own", key: own.id, own });
    }
    return list;
  }, [hiddenOpen, mine, pausedOpen, peers, t]);

  const renderItem = useCallback(
    (item: Item): ReactElement => {
      switch (item.kind) {
        case "heading":
          return (
            <Text variant="title" role="heading" paddingTop="$xl">
              {item.title}
            </Text>
          );
        case "fold":
          return <Fold item={item} />;
        case "peer":
          return (
            <PeerListingRow
              entry={item.entry}
              place={item.place}
              display={display}
            />
          );
        case "own":
          return <OwnListingRow own={item.own} display={display} />;
      }
    },
    [display],
  );

  return (
    <AppScreen route={ROUTE} fill>
      <Stack flex={1} gap="$none" position="relative">
        <VirtualList
          testID="listings-list"
          data={items}
          keyOf={keyOf}
          renderItem={renderItem}
          header={
            items.length > 0 ? (
              <Text color="$colorMuted" paddingTop="$sm">
                {t("listingsLead")}
              </Text>
            ) : undefined
          }
          footer={
            items.length > 0 ? (
              <Text
                variant="label"
                fontWeight="$regular"
                color="$colorMuted"
                paddingTop="$xl"
              >
                {t("listingsMutualOnly")}
              </Text>
            ) : undefined
          }
          empty={
            loaded ? (
              <EmptyState
                icon="Package"
                title={t("listingsEmpty")}
                description={t("listingsMutualOnly")}
              />
            ) : (
              <LoadingState label={t("loading")} />
            )
          }
          bottomInset={floatingActionButtonClearance}
        />
        <FloatingActionButton
          icon="Plus"
          label={t("listingAddNew")}
          onPress={() => push({ kind: "listingNew" })}
          testID="listing-add"
          tourTarget="listing-add"
        />
      </Stack>
    </AppScreen>
  );
}
