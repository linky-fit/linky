import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { contactsFilterOpenAtom } from "@linky-fit/linky-core/state/contacts/contactsList";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import {
  Avatar,
  border,
  EmptyState,
  IconButton,
  NavigationRail,
  Pressable,
  Row,
  Screen,
  ScrollView,
  Stack,
  TabBar,
  Text,
  TourTargetScope,
  useMedia,
  useTourTarget,
  type NavItem,
} from "@linky-fit/ui";
import { useIsFocused } from "expo-router";
import { memo, useMemo, type ReactNode } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CollaborationHome } from "../collaboration/CollaborationHome";
import { ContactsList } from "../contacts/ContactScreens";
import { AppScreen } from "../navigation/AppScreen";
import {
  openTab,
  useCurrentRoute,
  useNavigate,
  useTabsAtBottom,
} from "../navigation/navigate";
import {
  sectionOf,
  titleOf,
  type Section,
  type TabKind,
} from "../navigation/routes";
import { ProfileView } from "../profile/ProfileScreens";
import { ScanButton } from "../scan/ScanButton";
import { SettingsHome } from "../settings/SettingsHome";
import { WalletHome } from "../wallet/WalletHome";

const SECTION_ITEMS = {
  contacts: { icon: "Users", label: "contactsTitle", testID: undefined },
  wallet: { icon: "Wallet", label: "wallet", testID: "open-wallet" },
  collaboration: {
    icon: "Handshake",
    label: "collaboration",
    testID: "open-collaboration",
  },
  settings: { icon: "Settings", label: "settings", testID: "open-menu" },
} as const;

const SELECT_HINT = {
  contacts: { icon: "MessageCircle", title: "contactsSelectHint" },
  collaboration: { icon: "Handshake", title: "collaborationSelectHint" },
  settings: { icon: "Settings", title: "settingsSelectHint" },
} as const satisfies Partial<Record<Section, { icon: string; title: I18nKey }>>;

const hasListPane = (kind: TabKind): kind is keyof typeof SELECT_HINT =>
  kind in SELECT_HINT;

const useSectionItem = () => {
  const { t } = useTranslation();
  return (section: Section): NavItem<Section> => ({
    value: section,
    label: t(SECTION_ITEMS[section].label),
    icon: SECTION_ITEMS[section].icon,
    testID: SECTION_ITEMS[section].testID,
    tourTarget: SECTION_ITEMS[section].testID,
  });
};

function ProfileAvatar({ size }: { readonly size?: "xs" | undefined }) {
  const npub = useAtomValue(currentNpubAtom);
  const { effectiveProfileName, effectiveProfilePicture } =
    useEffectiveProfile();
  return (
    <Avatar
      name={effectiveProfileName ?? (npub ? formatShortNpub(npub) : "?")}
      uri={effectiveProfilePicture ?? undefined}
      size={size}
    />
  );
}

function Scrolling({ children }: { readonly children: ReactNode }) {
  return (
    <ScrollView
      flex={1}
      contentContainerStyle={{ flexGrow: 1 }}
      keyboardShouldPersistTaps="handled"
    >
      <Screen>{children}</Screen>
    </ScrollView>
  );
}

export const SectionHome = memo(function SectionHome({
  kind,
  inPane = false,
}: {
  readonly kind: TabKind;
  readonly inPane?: boolean;
}) {
  if (kind === "contacts") return <ContactsList inPane={inPane} />;
  return (
    <Scrolling>
      {kind === "profile" ? (
        <ProfileView />
      ) : kind === "settings" ? (
        <SettingsHome inPane={inPane} />
      ) : kind === "wallet" ? (
        <WalletHome />
      ) : (
        <CollaborationHome inPane={inPane} />
      )}
    </Scrolling>
  );
});

function TabLeading({ kind }: { readonly kind: TabKind }) {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const [filterOpen, setFilterOpen] = useAtom(contactsFilterOpenAtom);
  const profileEditTarget = useTourTarget("profile-edit");
  if (kind === "contacts")
    return (
      <IconButton
        icon="Search"
        size="sm"
        variant={filterOpen ? "secondary" : "ghost"}
        accessibilityLabel={t("contactsFilterToggle")}
        testID="contacts-search-toggle"
        onPress={() => setFilterOpen(!filterOpen)}
      />
    );
  if (kind === "profile")
    return (
      <IconButton
        icon="Pencil"
        size="sm"
        accessibilityLabel={t("edit")}
        testID="profile-edit-button"
        ref={profileEditTarget}
        onPress={() => push({ kind: "profileEdit" })}
      />
    );
  return null;
}

export function TabRoot({ kind }: { readonly kind: TabKind }) {
  const { t } = useTranslation();
  const { wide } = useMedia();
  const picks = wide && hasListPane(kind);
  const route = useMemo(() => ({ kind }), [kind]);
  return (
    <AppScreen
      route={route}
      fill
      leading={picks ? null : <TabLeading kind={kind} />}
      trailing={
        <ScanButton
          entryPoint={
            kind === "contacts" || kind === "profile" ? "contacts" : "send"
          }
        />
      }
    >
      {picks ? (
        <Stack flex={1} justifyContent="center">
          <EmptyState
            icon={SELECT_HINT[kind].icon}
            title={t(SELECT_HINT[kind].title)}
          />
        </Stack>
      ) : (
        <SectionHome kind={kind} />
      )}
    </AppScreen>
  );
}

export const AppTabBar = memo(function AppTabBar({
  active,
}: {
  readonly active: TabKind;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const item = useSectionItem();
  const items: NavItem<TabKind>[] = [
    {
      value: "profile",
      label: t("profile"),
      testID: "profile-qr-button",
      tourTarget: "profile-qr-button",
      leading: <ProfileAvatar size="xs" />,
    },
    item("contacts"),
    item("wallet"),
    item("collaboration"),
    item("settings"),
  ];
  return (
    <TourTargetScope active={useIsFocused()}>
      <Stack backgroundColor="$surface" paddingBottom={insets.bottom}>
        <TabBar
          accessibilityLabel={t("list")}
          items={items}
          value={active}
          onValueChange={(tab) => {
            if (tab !== active) openTab(tab, true);
          }}
        />
      </Stack>
    </TourTargetScope>
  );
});

export function AppRail() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const item = useSectionItem();
  const current = useCurrentRoute();
  const tabsAtBottom = useTabsAtBottom();
  const profileIsOpen =
    current?.kind === "profile" || current?.kind === "profileEdit";
  const profileTarget = useTourTarget("profile-qr-button");
  return (
    <Row
      alignItems="stretch"
      backgroundColor="$surface"
      paddingTop={insets.top}
      paddingBottom={insets.bottom}
    >
      <NavigationRail
        accessibilityLabel={t("menu")}
        header={
          <Pressable
            ref={profileTarget}
            padding="$xs"
            borderRadius="$pill"
            backgroundColor={profileIsOpen ? "$accentSoft" : "$transparent"}
            aria-current={profileIsOpen ? "page" : undefined}
            aria-label={t("profile")}
            testID="profile-qr-button"
            onPress={() => openTab("profile", tabsAtBottom)}
          >
            <ProfileAvatar />
          </Pressable>
        }
        items={[item("contacts"), item("wallet"), item("collaboration")]}
        footerItems={[item("settings")]}
        value={
          profileIsOpen || current === null ? undefined : sectionOf(current)
        }
        onValueChange={(section) => openTab(section, tabsAtBottom)}
      />
    </Row>
  );
}

export function SectionListPane() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const current = useCurrentRoute();
  if (current === null || current.kind === "wallet") return null;
  const section = sectionOf(current);
  return (
    <Stack
      width="$sidebar"
      flexShrink={0}
      gap="$none"
      paddingTop={insets.top}
      borderRightWidth={border.hairline}
      borderColor="$borderColor"
      testID="section-list-pane"
    >
      <Stack paddingHorizontal="$xl" paddingTop="$xl">
        <Text variant="heading" color="$colorStrong" role="heading">
          {t(titleOf(section))}
        </Text>
      </Stack>
      <SectionHome kind={section} inPane />
    </Stack>
  );
}
