import type { SharedListing } from "@linky-fit/linkstr";
import {
  applyMessageMentionSuggestion,
  getListingMentionSuggestions,
  getMessageMentionQuery,
  getMessageMentionSuggestions,
  removeMessageMentionQuery,
  type MessageMentionListing,
  type MessageMentionSuggestion,
} from "@linky-fit/linky-core/lib/messageMentions";
import {
  useListingPriceText,
  useMentionListings,
} from "@linky-fit/linky-core/react/collaboration/useCollaboration";
import { useMentionContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { firstName } from "@linky-fit/linky-core/utils/formatting";
import { Avatar, ListRow, Stack, Text } from "@linky-fit/ui";
import { useMemo, type ReactNode } from "react";
import type { GetContactInfo } from "./MessagePills";

/**
 * The suggestions for the `@` mention at the caret: contacts and contact
 * groups insert their npubs, listings attach through `attachListing`, which
 * is null where the message cannot carry one.
 */
export function useMentionPicker({
  draft,
  caret,
  replace,
  ownNpub,
  attachListing,
  getNpubMessageContactInfo,
}: {
  readonly draft: string;
  readonly caret: number;
  readonly replace: (next: { caret: number; value: string }) => void;
  readonly ownNpub: string | null;
  readonly attachListing: ((shared: SharedListing) => void) | null;
  readonly getNpubMessageContactInfo: GetContactInfo;
}): ReactNode {
  const { t } = useTranslation();
  const query = useMemo(
    () => getMessageMentionQuery(draft, caret),
    [caret, draft],
  );
  const contacts = useMentionContacts(query !== null);
  const listings = useMentionListings(query !== null && attachListing !== null);
  const suggestions = useMemo(
    () =>
      query
        ? getMessageMentionSuggestions([...contacts], query.query, ownNpub)
        : [],
    [contacts, query, ownNpub],
  );
  const listingSuggestions = useMemo(
    () =>
      query && attachListing
        ? getListingMentionSuggestions(listings, query.query)
        : [],
    [attachListing, listings, query],
  );
  const listingPriceText = useListingPriceText();

  if (!query || (suggestions.length === 0 && listingSuggestions.length === 0))
    return null;
  const select = (suggestion: MessageMentionSuggestion) =>
    replace(applyMessageMentionSuggestion(draft, query, suggestion));
  const selectListing = ({ shared }: MessageMentionListing) => {
    replace(removeMessageMentionQuery(draft, query));
    attachListing?.(shared);
  };
  return (
    <Stack
      role="list"
      maxHeight="$qr"
      overflow="scroll"
      paddingVertical="$xs"
      paddingHorizontal="$md"
      borderRadius="$control"
      backgroundColor="$surfaceRaised"
    >
      {suggestions.map((suggestion) =>
        suggestion.kind === "group" ? (
          <ListRow
            key={`group-${suggestion.groupName}`}
            title={`@${suggestion.groupName}`}
            meta={t("chatMentionGroupCount").replace(
              "{count}",
              String(suggestion.contacts.length),
            )}
            chevron={false}
            onPress={() => select(suggestion)}
          />
        ) : (
          <ListRow
            key={`contact-${suggestion.contact.npub}`}
            testID="chat-mention-suggestion"
            leading={
              <Avatar
                name={suggestion.contact.name}
                uri={
                  getNpubMessageContactInfo(suggestion.contact.npub)
                    ?.pictureUrl ?? undefined
                }
                size="sm"
              />
            }
            title={suggestion.contact.name}
            meta={suggestion.contact.groupName ?? undefined}
            chevron={false}
            onPress={() => select(suggestion)}
          />
        ),
      )}
      {listingSuggestions.length > 0 ? (
        <Stack role="group" aria-label={t("chatMentionListings")}>
          <Text eyebrow paddingTop="$xs">
            {t("chatMentionListings")}
          </Text>
          {listingSuggestions.map((suggestion) => (
            <ListRow
              key={`listing-${suggestion.shared.author}-${suggestion.shared.listing.id}`}
              icon="Package"
              title={suggestion.shared.listing.title}
              description={
                suggestion.authorName === null
                  ? t("listingYours")
                  : firstName(suggestion.authorName)
              }
              value={listingPriceText(suggestion.shared.listing)}
              chevron={false}
              onPress={() => selectListing(suggestion)}
              testID="chat-mention-listing"
            />
          ))}
        </Stack>
      ) : null}
    </Stack>
  );
}
