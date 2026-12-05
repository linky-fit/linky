import { Avatar, NavigationRail, Pressable } from "@linky-fit/ui";
import React from "react";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { useTranslation } from "../app/hooks/shell";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import {
  getDesktopRouteSection,
  getDesktopSectionRoute,
} from "../app/routes/desktopRouteSection";
import { navigateTo, useRouting } from "../hooks/useRouting";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";

export function DesktopNavigation(): React.ReactElement {
  const route = useRouting();
  const { t } = useTranslation();
  const currentNpub = useAtomValue(currentNpubAtom);
  const { effectiveProfileName, effectiveProfilePicture } =
    useEffectiveProfile();
  const profileIsOpen =
    route.kind === "profile" || route.kind === "profileEdit";

  return (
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
          onPress={() => navigateTo({ route: "profile" })}
        >
          <Avatar
            name={
              effectiveProfileName ??
              (currentNpub ? formatShortNpub(currentNpub) : "?")
            }
            uri={effectiveProfilePicture ?? undefined}
          />
        </Pressable>
      }
      items={[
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
      ]}
      footerItems={[
        {
          value: "settings",
          label: t("settings"),
          icon: "Settings",
          testID: "open-menu",
        },
      ]}
      value={profileIsOpen ? undefined : getDesktopRouteSection(route)}
      onValueChange={(section) =>
        navigateTo({ route: getDesktopSectionRoute(section) })
      }
    />
  );
}
