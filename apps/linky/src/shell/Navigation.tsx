import { newMintPaymentCountAtom } from "@linky-fit/linky-core/state/wallet/untrustedReceipts";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import {
  Avatar,
  NavigationRail,
  Pressable,
  Row,
  Stack,
  TabBar,
  Text,
  TourTargetScope,
  border,
  useTourTarget,
  type NavItem,
} from "@linky-fit/ui";
import { useIsFocused } from "expo-router";
import { memo } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  openTab,
  useCurrentRoute,
  useTabsAtBottom,
} from "../navigation/navigate";
import {
  sectionOf,
  titleOf,
  type Section,
  type TabKind,
} from "../navigation/routes";
import { hasUnreadConversationsAtom } from "../chat/unreadConversations";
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
  const payments = useAtomValue(newMintPaymentCountAtom);
  const unread = useAtomValue(hasUnreadConversationsAtom);
  const notices: Partial<Record<Section, string>> = {
    ...(unread ? { contacts: t("chatUnreadDivider") } : {}),
    ...(payments > 0 ? { wallet: `${t("mintWaiting")} (${payments})` } : {}),
  };
  return (section: Section): NavItem<Section> => {
    const { icon, label, testID } = SECTION_ITEMS[section];
    const notice = notices[section];
    return {
      value: section,
      label: notice ? `${t(label)} · ${notice}` : t(label),
      indicator: notice ? "accent" : undefined,
      icon,
      testID,
      tourTarget: testID,
    };
  };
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

/** The docked tab bar of phone screens, shown on the tab roots. */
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

/** The section column of wide screens, with the profile above the sections. */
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

/** The current section's list beside the detail on wide screens; the wallet root fills the space alone. */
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
