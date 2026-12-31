import { useAtomValue } from "@linky-fit/linkstr-react";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { useAddressBook } from "@linky-fit/linky-core/react/contacts/useAddressBook";
import { useOpenNewContactPage } from "@linky-fit/linky-core/react/contacts/useContactActions";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { contactsLoadedAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import {
  Avatar,
  Chip,
  EmptyState,
  IconButton,
  ListRow,
  LoadingState,
  Row,
  ScrollView,
  Stack,
  Text,
  TextField,
  VirtualList,
  keepInputFocus,
} from "@linky-fit/ui";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate } from "../navigation/navigate";
import { useContactsNavigate } from "./useContactsNavigate";

const ROUTE = { kind: "settingsContacts" } as const;

export function AddressBookScreen() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const add = useOpenNewContactPage(useContactsNavigate(ROUTE));
  const loaded = useAtomValue(contactsLoadedAtom);
  const pictures = useNostrPictureByNpub();
  const { rows, groups, group, setGroup, query, setQuery } = useAddressBook();
  return (
    <AppScreen
      route={ROUTE}
      fill
      trailing={
        <IconButton
          icon="UserPlus"
          size="sm"
          accessibilityLabel={t("addContact")}
          testID="address-book-add"
          onPress={add}
        />
      }
    >
      <Stack
        gap="$sm"
        paddingHorizontal="$xl"
        paddingTop="$sm"
        paddingBottom="$xs"
      >
        <TextField
          label={t("contactsSearchPlaceholder")}
          hideLabel
          placeholder={t("contactsSearchPlaceholder")}
          value={query}
          onChangeText={setQuery}
          autoCapitalize="none"
          autoCorrect={false}
          enterKeyHint="search"
          testID="address-book-search"
          trailing={
            query ? (
              <IconButton
                icon="X"
                size="sm"
                fullTouchTarget
                variant="secondary"
                onMouseDown={keepInputFocus}
                accessibilityLabel={t("contactsSearchClear")}
                onPress={() => setQuery("")}
              />
            ) : null
          }
        />
        {groups.length ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            aria-label={t("group")}
          >
            <Row gap="$sm" paddingVertical="$xs">
              <Chip
                label={t("all")}
                selected={group === null}
                onPress={() => setGroup(null)}
              />
              {groups.map((name) => (
                <Chip
                  key={name}
                  label={name}
                  selected={group === name}
                  onPress={() => setGroup(group === name ? null : name)}
                />
              ))}
            </Row>
          </ScrollView>
        ) : null}
      </Stack>
      <VirtualList
        data={rows}
        keyOf={(row) => row.id}
        empty={
          loaded ? (
            <EmptyState
              title={t(
                query.trim() ? "contactSearchNoResult" : "noContactsYet",
              )}
            />
          ) : (
            <LoadingState label={t("loading")} />
          )
        }
        renderItem={(row) => (
          <Stack gap="$xs">
            {row.heading ? (
              <Text eyebrow paddingTop="$md">
                {row.heading}
              </Text>
            ) : null}
            <ListRow
              title={row.title}
              description={row.description || undefined}
              leading={
                <Avatar
                  name={row.title}
                  uri={contactPictureUrl(row.npub, pictures) ?? undefined}
                />
              }
              testID="address-book-contact"
              onPress={() => push({ kind: "contactEdit", id: row.id })}
            />
          </Stack>
        )}
      />
    </AppScreen>
  );
}
