import { useAtomValue } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { ListRow, Section, Stack, Text } from "@linky-fit/ui";
import { useCurrentRoute, useNavigate } from "../navigation/navigate";
import { NotBuiltBody } from "../navigation/NotBuilt";
import { SignOutButton } from "../SignOutButton";

/** The settings built so far, with log out, above the placeholder for the rest. */
export function SessionHome() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const npub = useAtomValue(currentNpubAtom);
  const routeKind = useCurrentRoute()?.kind;
  return (
    <Stack gap="$lg">
      <Section grouped title={t("settingsGeneral")}>
        <ListRow
          icon="Ban"
          title={t("blocked")}
          active={routeKind === "settingsBlocked"}
          testID="settings-blocked"
          onPress={() => push({ kind: "settingsBlocked" })}
        />
      </Section>
      <Text variant="caption" testID="session-npub">
        {npub}
      </Text>
      <SignOutButton />
      <NotBuiltBody route={{ kind: "settings" }} />
    </Stack>
  );
}
