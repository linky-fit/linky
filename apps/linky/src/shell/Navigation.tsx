import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { useTranslation } from "@linky-fit/linky-core/react/misc";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile";
import { contactsFilterOpenAtom } from "@linky-fit/linky-core/state/contacts";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session";
import { formatShortNpub } from "@linky-fit/linky-core/utils";
import * as UI from "@linky-fit/ui";
import { useIsFocused } from "expo-router";
import { memo, useMemo } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CollaborationHome } from "../collaboration/screens";
import { ContactsList } from "../contacts/ContactScreens";
import { AppScreen } from "../navigation/AppScreen";
import * as Nav from "../navigation/navigate";
import { ProfileView } from "../profile/ProfileScreens";
import { ScanButton } from "../scan/ScanSheet";
import { SettingsHome } from "../settings/screens";
import { WalletHome } from "../wallet/screens";
const SECTIONS = {
  contacts: ["Users", "contactsTitle", undefined],
  wallet: ["Wallet", "wallet", "open-wallet"],
  collaboration: ["Handshake", "collaboration", "open-collaboration"],
  settings: ["Settings", "settings", "open-menu"],
} as const;
const HINTS = {
  contacts: ["MessageCircle", "contactsSelectHint"],
  collaboration: ["Handshake", "collaborationSelectHint"],
  settings: ["Settings", "settingsSelectHint"],
} as const satisfies Partial<Record<Nav.Section, readonly [string, I18nKey]>>;
const hasPane = (k: Nav.TabKind): k is keyof typeof HINTS => k in HINTS;
const useSectionItem = () => {
  const { t } = useTranslation();
  return (value: Nav.Section): UI.NavItem<Nav.Section> => {
    const [icon, label, testID] = SECTIONS[value];
    return { value, label: t(label), icon, testID, tourTarget: testID };
  };
};
function ProfileAvatar({ size }: { size?: "xs" | undefined }) {
  const npub = useAtomValue(currentNpubAtom);
  const { effectiveProfileName, effectiveProfilePicture } =
    useEffectiveProfile();
  return (
    <UI.Avatar
      name={effectiveProfileName ?? (npub ? formatShortNpub(npub) : "?")}
      uri={effectiveProfilePicture ?? undefined}
      size={size}
    />
  );
}
const SectionHome = memo(function SectionHome({
  kind,
  inPane = false,
}: {
  kind: Nav.TabKind;
  inPane?: boolean;
}) {
  if (kind === "contacts") return <ContactsList inPane={inPane} />;
  const body =
    kind === "profile" ? (
      <ProfileView />
    ) : kind === "settings" ? (
      <SettingsHome inPane={inPane} />
    ) : kind === "wallet" ? (
      <WalletHome />
    ) : (
      <CollaborationHome inPane={inPane} />
    );
  return (
    <UI.ScrollView
      flex={1}
      contentContainerStyle={{ flexGrow: 1 }}
      keyboardShouldPersistTaps="handled"
    >
      <UI.Screen>{body}</UI.Screen>
    </UI.ScrollView>
  );
});
function TabLeading({ kind }: { kind: Nav.TabKind }) {
  const { t } = useTranslation();
  const { push } = Nav.useNavigate();
  const [filterOpen, setFilterOpen] = useAtom(contactsFilterOpenAtom);
  const editRef = UI.useTourTarget("profile-edit");
  if (kind === "contacts")
    return (
      <UI.IconButton
        icon="Search"
        size="sm"
        variant={filterOpen ? "secondary" : "ghost"}
        accessibilityLabel={t("contactsFilterToggle")}
        testID="contacts-search-toggle"
        onPress={() => setFilterOpen(!filterOpen)}
      />
    );
  if (kind !== "profile") return null;
  return (
    <UI.IconButton
      icon="Pencil"
      size="sm"
      accessibilityLabel={t("edit")}
      testID="profile-edit-button"
      ref={editRef}
      onPress={() => push({ kind: "profileEdit" })}
    />
  );
}
export function TabRoot({ kind }: { readonly kind: Nav.TabKind }) {
  const { t } = useTranslation();
  const picks = UI.useMedia().wide && hasPane(kind);
  const route = useMemo(() => ({ kind }), [kind]);
  const entry = kind === "contacts" || kind === "profile" ? "contacts" : "send";
  return (
    <AppScreen
      route={route}
      fill
      leading={picks ? null : <TabLeading kind={kind} />}
      trailing={<ScanButton entryPoint={entry} />}
    >
      {picks ? (
        <UI.Stack flex={1} justifyContent="center">
          <UI.EmptyState icon={HINTS[kind][0]} title={t(HINTS[kind][1])} />
        </UI.Stack>
      ) : (
        <SectionHome kind={kind} />
      )}
    </AppScreen>
  );
}
export const AppTabBar = memo(function AppTabBar({
  active,
}: {
  readonly active: Nav.TabKind;
}) {
  const { t } = useTranslation();
  const { bottom } = useSafeAreaInsets();
  const item = useSectionItem();
  const items: UI.NavItem<Nav.TabKind>[] = [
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
    <UI.TourTargetScope active={useIsFocused()}>
      <UI.Stack backgroundColor="$surface" paddingBottom={bottom}>
        <UI.TabBar
          accessibilityLabel={t("list")}
          items={items}
          value={active}
          onValueChange={(tab) => tab !== active && Nav.openTab(tab, true)}
        />
      </UI.Stack>
    </UI.TourTargetScope>
  );
});
export function AppRail() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const item = useSectionItem();
  const cur = Nav.useCurrentRoute();
  const bottom = Nav.useTabsAtBottom();
  const onProfile = cur?.kind === "profile" || cur?.kind === "profileEdit";
  const profileRef = UI.useTourTarget("profile-qr-button");
  return (
    <UI.Row
      alignItems="stretch"
      backgroundColor="$surface"
      paddingTop={insets.top}
      paddingBottom={insets.bottom}
    >
      <UI.NavigationRail
        accessibilityLabel={t("menu")}
        header={
          <UI.Pressable
            ref={profileRef}
            padding="$xs"
            borderRadius="$pill"
            backgroundColor={onProfile ? "$accentSoft" : "$transparent"}
            aria-current={onProfile ? "page" : undefined}
            aria-label={t("profile")}
            testID="profile-qr-button"
            onPress={() => Nav.openTab("profile", bottom)}
          >
            <ProfileAvatar />
          </UI.Pressable>
        }
        items={[item("contacts"), item("wallet"), item("collaboration")]}
        footerItems={[item("settings")]}
        value={onProfile || !cur ? undefined : Nav.sectionOf(cur)}
        onValueChange={(s) => Nav.openTab(s, bottom)}
      />
    </UI.Row>
  );
}
export function SectionListPane() {
  const { t } = useTranslation();
  const { top } = useSafeAreaInsets();
  const cur = Nav.useCurrentRoute();
  if (!cur || cur.kind === "wallet") return null;
  const section = Nav.sectionOf(cur);
  return (
    <UI.Stack
      width="$sidebar"
      flexShrink={0}
      gap="$none"
      paddingTop={top}
      borderRightWidth={UI.border.hairline}
      borderColor="$borderColor"
      testID="section-list-pane"
    >
      <UI.Stack paddingHorizontal="$xl" paddingTop="$xl">
        <UI.Text variant="heading" color="$colorStrong" role="heading">
          {t(Nav.titleOf(section))}
        </UI.Text>
      </UI.Stack>
      <SectionHome kind={section} inPane />
    </UI.Stack>
  );
}
