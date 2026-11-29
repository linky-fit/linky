import { useAtomValue } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import {
  Avatar,
  NavigationRail,
  Pressable,
  Row,
  ScrollView,
  Stack,
  TabBar,
  Text,
  border,
  type NavItem,
} from "@linky-fit/ui";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  openTab,
  useCurrentDestination,
  useTabsAtBottom,
} from "../navigation/navigate";
import {
  sectionOf,
  titleOf,
  type Section,
  type TabKind,
} from "../navigation/routes";
import { SectionHome } from "./TabRoot";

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

const useSectionItem = () => {
  const { t } = useTranslation();
  return (section: Section): NavItem<Section> => ({
    value: section,
    label: t(SECTION_ITEMS[section].label),
    icon: SECTION_ITEMS[section].icon,
    testID: SECTION_ITEMS[section].testID,
  });
};

function ProfileAvatar({ size }: { readonly size?: "xs" | undefined }) {
  const npub = useAtomValue(currentNpubAtom);
  return <Avatar name={npub ? formatShortNpub(npub) : "?"} size={size} />;
}

/** The docked tab bar of phone screens, shown on the tab roots. */
export function AppTabBar({ active }: { readonly active: TabKind }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const item = useSectionItem();
  const items: NavItem<TabKind>[] = [
    {
      value: "profile",
      label: t("profile"),
      testID: "profile-qr-button",
      leading: <ProfileAvatar size="xs" />,
    },
    item("contacts"),
    item("wallet"),
    item("collaboration"),
    item("settings"),
  ];
  return (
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
  );
}

/** The section column of wide screens, with the profile above the sections. */
export function AppRail() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const item = useSectionItem();
  const current = useCurrentDestination();
  const tabsAtBottom = useTabsAtBottom();
  const profileIsOpen =
    current?.kind === "profile" || current?.kind === "profileEdit";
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

/** The current section's list beside the detail on wide screens; the wallet root fills the space alone. */
export function SectionListPane() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const current = useCurrentDestination();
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
      <ScrollView flex={1}>
        <Stack padding="$xl" gap="$lg">
          <Text variant="heading" color="$colorStrong" role="heading">
            {t(titleOf(section))}
          </Text>
          <SectionHome kind={section} />
        </Stack>
      </ScrollView>
    </Stack>
  );
}
