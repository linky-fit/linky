import { encodeNpub, type Pubkey } from "@linky-fit/linkstr";
import { ownReportsAtom } from "@linky-fit/linky-core/state/contacts/reports";
import { reportKey } from "@linky-fit/linky-core/lib/contactReports";
import { moderationTargetAtom } from "@linky-fit/linky-core/react/contacts/useModeration";
import { usePeerListings } from "@linky-fit/linky-core/react/collaboration/useCollaboration";
import { useSetListingHidden } from "@linky-fit/linky-core/react/collaboration/useListingMarks";
import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { useSetPubkeyBlocked } from "@linky-fit/linky-core/react/contacts/useContactActions";
import { useContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { blockListAtom } from "@linky-fit/linky-core/state/contacts/blockList";
import { profileCacheAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import { getContactName } from "@linky-fit/linky-core/utils/contactName";
import {
  formatShortNpub,
  getBestNostrName,
} from "@linky-fit/linky-core/utils/formatting";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { Avatar, Button, Stack, ListRow, Section, Text } from "@linky-fit/ui";
import { AppScreen } from "../navigation/AppScreen";

const ROUTE = { kind: "settingsBlocked" } as const;

/** The block list, each entry named by its contact or profile, with unblock. */
export function BlockedScreen() {
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const contacts = useContacts();
  const profiles = useAtomValue(profileCacheAtom);
  const setPubkeyBlocked = useSetPubkeyBlocked();
  const reports = useAtomValue(ownReportsAtom);
  const open = useAtomSet(moderationTargetAtom);
  const { hidden, pinned, offered, wanted } = usePeerListings();
  const listings = [...hidden, ...pinned, ...offered, ...wanted];
  const setHidden = useSetListingHidden();
  const blocked = useAtomValue(blockListAtom);

  const contactNameByNpub = new Map(
    contacts.flatMap((contact) => {
      const npub = normalizeNpubIdentifier(contact.npub ?? "");
      const name = getContactName(contact);
      return npub && name ? [[npub, name] as const] : [];
    }),
  );

  const nameOf = (npub: string) => {
    const metadata = profiles.metadataByNpub[npub];
    return (
      contactNameByNpub.get(npub) ??
      (metadata ? getBestNostrName(metadata) : null) ??
      formatShortNpub(npub)
    );
  };

  const unblock = (pubkey: Pubkey) => {
    setPubkeyBlocked(pubkey, false);
    setStatus(t("unblocked"));
  };

  return (
    <AppScreen route={ROUTE}>
      <Stack gap="$lg">
        {blocked.length === 0 ? (
          <Section title={t("blocked")} grouped>
            <ListRow icon="Ban" title={t("blockedEmpty")} />
          </Section>
        ) : (
          <>
            <Section title={t("blocked")} grouped>
              {blocked.map((pubkey) => {
                const npub = encodeNpub(pubkey);
                const name = nameOf(npub);
                return (
                  <ListRow
                    key={pubkey}
                    title={name}
                    leading={
                      <Avatar
                        name={name}
                        uri={profiles.pictureByNpub[npub] ?? undefined}
                      />
                    }
                    testID={`blocked-${pubkey}`}
                    trailing={
                      <Button
                        size="sm"
                        variant="secondary"
                        onPress={() => unblock(pubkey)}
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
        {reports?.length ? (
          <Section grouped title={t("myReports")}>
            {reports.map((report) => {
              const npub = encodeNpub(report.author);
              const title = listings.find(
                (h) =>
                  h.author === report.author &&
                  h.listing.id === report.listingId,
              )?.listing.title;
              const person = nameOf(npub);
              return (
                <ListRow
                  key={reportKey(report)}
                  icon="Flag"
                  title={
                    report.listingId
                      ? (title ??
                        t("listingDetailTitle") +
                          " · " +
                          report.listingId.slice(0, 8))
                      : person
                  }
                  description={
                    report.listingId
                      ? person + " · " + t("withdrawReport")
                      : t("withdrawReport")
                  }
                  testID="my-report"
                  onPress={() => open(report)}
                />
              );
            })}
          </Section>
        ) : null}
        {hidden.length ? (
          <Section grouped title={t("listingsHidden")}>
            {hidden.map(({ listing, author }) => (
              <ListRow
                key={reportKey({ author, listingId: listing.id })}
                title={listing.title}
                trailing={
                  <Button
                    variant="secondary"
                    size="sm"
                    onPress={() => void setHidden(author, listing.id, false)}
                  >
                    {t("listingShow")}
                  </Button>
                }
              />
            ))}
          </Section>
        ) : null}
        <Section title={t("communityRules")}>
          <Text color="$colorSubtle">{t("communityBody")}</Text>
        </Section>
      </Stack>
    </AppScreen>
  );
}
