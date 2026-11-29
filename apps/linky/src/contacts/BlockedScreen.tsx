import { encodeNpub, type Pubkey } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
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
import {
  Avatar,
  Button,
  EmptyState,
  ListRow,
  Section,
  Text,
} from "@linky-fit/ui";
import { AppScreen } from "../navigation/AppScreen";

const ROUTE = { kind: "settingsBlocked" } as const;

/** The block list, each entry named by its contact or profile, with unblock. */
export function BlockedScreen() {
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const contacts = useContacts();
  const profiles = useAtomValue(profileCacheAtom);
  const setPubkeyBlocked = useSetPubkeyBlocked();
  const blocked = useAtomValue(blockListAtom);

  const contactNameByNpub = new Map(
    contacts.flatMap((contact) => {
      const npub = normalizeNpubIdentifier(contact.npub ?? "");
      const name = getContactName(contact);
      return npub && name ? [[npub, name] as const] : [];
    }),
  );

  const unblock = (pubkey: Pubkey) => {
    setPubkeyBlocked(pubkey, false);
    setStatus(t("unblocked"));
  };

  return (
    <AppScreen route={ROUTE}>
      {blocked.length === 0 ? (
        <EmptyState
          icon="Ban"
          title={t("blockedEmpty")}
          description={t("blockedIntro")}
        />
      ) : (
        <>
          <Section grouped>
            {blocked.map((pubkey) => {
              const npub = encodeNpub(pubkey);
              const metadata = profiles.metadataByNpub[npub];
              const name =
                contactNameByNpub.get(npub) ??
                (metadata ? getBestNostrName(metadata) : null) ??
                formatShortNpub(npub);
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
    </AppScreen>
  );
}
