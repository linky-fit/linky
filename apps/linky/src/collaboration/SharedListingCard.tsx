import { blockListAtom } from "@linky-fit/linky-core/state/contacts/blockList";
import { listingKey } from "@linky-fit/linksync";
import {
  useHiddenListingKeys,
  useSetListingHidden,
} from "@linky-fit/linky-core/react/collaboration/useListingMarks";
import { encodeNpub, type SharedListing } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useListingPriceText } from "@linky-fit/linky-core/react/collaboration/useCollaboration";
import { useNpubMessageContactInfo } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { firstName } from "@linky-fit/linky-core/utils/formatting";
import { Button, Icon, Pill, Pressable, Row, Stack, Text } from "@linky-fit/ui";
import { ListingImage } from "./ListingImage";

/** The listing a chat message carries: photo, whose it is, side, title, price and the start of its description; a tap opens the copy. */
export function SharedListingCard({
  shared: { author, listing },
  onOpen,
}: {
  readonly shared: SharedListing;
  readonly onOpen: () => void;
}) {
  const { t } = useTranslation();
  const priceText = useListingPriceText();
  const ownPubkey = useAtomValue(currentPubkeyAtom);
  const authorName =
    useNpubMessageContactInfo()(encodeNpub(author))?.displayName ?? "";
  const hidden = useHiddenListingKeys().has(listingKey(author, listing.id));
  const show = useSetListingHidden();
  if (useAtomValue(blockListAtom).includes(author))
    return <Text>{t("listingNotFound")}</Text>;
  if (hidden)
    return (
      <Button
        icon="Eye"
        variant="secondary"
        onPress={() => void show(author, listing.id, false)}
      >
        {t("listingShow")}
      </Button>
    );
  return (
    <Stack width="100%" gap="$sm" testID="chat-shared-listing">
      {listing.image ? (
        <ListingImage
          source={listing.image}
          label={listing.title}
          onPress={onOpen}
        />
      ) : null}
      <Pressable
        onPress={onOpen}
        alignItems="stretch"
        width="100%"
        aria-label={`${listing.title}, ${priceText(listing)}`}
      >
        <Stack flex={1} gap="$sm">
          <Row justifyContent="space-between" alignItems="center" gap="$sm">
            <Text eyebrow numberOfLines={1} flexShrink={1}>
              {author === ownPubkey
                ? t("listingYours")
                : t("chatListingOf").replace("{name}", firstName(authorName))}
            </Text>
            <Pill
              size="sm"
              tone={listing.side === "offer" ? "accent" : "info"}
              label={t(
                listing.side === "offer"
                  ? "listingSideOffer"
                  : "listingSideWant",
              )}
            />
          </Row>
          <Row alignItems="center" gap="$sm">
            <Stack flex={1} gap="$xs">
              <Text bold>{listing.title}</Text>
              <Text variant="caption" color="$colorSubtle">
                {priceText(listing)}
              </Text>
              {listing.description ? (
                <Text
                  variant="caption"
                  color="$colorMuted"
                  numberOfLines={2}
                  testID="chat-shared-listing-description"
                >
                  {listing.description}
                </Text>
              ) : null}
            </Stack>
            <Icon name="ChevronRight" size="sm" color="$colorMuted" />
          </Row>
        </Stack>
      </Pressable>
    </Stack>
  );
}
