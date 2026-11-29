import { Avatar, Stack, TabBar } from "@linky-fit/ui";
import type { NavItem } from "@linky-fit/ui";
import React from "react";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { navigateTo } from "../hooks/useRouting";
import type { Translate } from "@linky-fit/linky-core/i18n/index";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";

export type BottomTabKey =
  | "profile"
  | "contacts"
  | "wallet"
  | "collaboration"
  | "settings";

const TAB_ROUTE = {
  collaboration: "collaboration",
  contacts: "contacts",
  profile: "profile",
  settings: "settings",
  wallet: "wallet",
} as const;

interface BottomTabBarProps {
  activeTab: BottomTabKey;
  t: Translate;
}

export function BottomTabBar({
  activeTab,
  t,
}: BottomTabBarProps): React.ReactElement {
  const currentNpub = useAtomValue(currentNpubAtom);
  const { effectiveProfileName, effectiveProfilePicture } =
    useEffectiveProfile();

  const items: NavItem<BottomTabKey>[] = [
    {
      value: "profile",
      label: t("profile"),
      testID: "profile-qr-button",
      leading: (
        <Avatar
          name={
            effectiveProfileName ??
            (currentNpub ? formatShortNpub(currentNpub) : "?")
          }
          uri={effectiveProfilePicture ?? undefined}
          size="xs"
        />
      ),
    },
    { value: "contacts", label: t("contactsTitle"), icon: "Users" },
    {
      value: "wallet",
      label: t("wallet"),
      icon: "Wallet",
      testID: "open-wallet",
    },
    {
      value: "collaboration",
      label: t("collaboration"),
      icon: "Handshake",
      testID: "open-collaboration",
    },
    {
      value: "settings",
      label: t("settings"),
      icon: "Settings",
      testID: "open-menu",
    },
  ];

  const changeTab = (tab: BottomTabKey) => {
    if (tab === activeTab) return;
    navigateTo({ route: TAB_ROUTE[tab] }, { replace: true });
  };

  return (
    <Stack backgroundColor="$surface" data-safe-area="bottom">
      <TabBar
        accessibilityLabel={t("list")}
        items={items}
        value={activeTab}
        onValueChange={changeTab}
      />
    </Stack>
  );
}
