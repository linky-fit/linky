import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  changelogNotesFor,
  parseChangelog,
} from "@linky-fit/linky-core/lib/changelog";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { normalizeLocale } from "@linky-fit/linky-core/utils/formatting";
import { Pill, Row, Section, Stack, Text } from "@linky-fit/ui";
import Constants from "expo-constants";
import { useMemo } from "react";
import { AppScreen } from "../navigation/AppScreen";

const changelog = Constants.expoConfig?.extra?.changelog;
const RELEASES = parseChangelog(typeof changelog === "string" ? changelog : "");

const onNightlyHost = (): boolean =>
  typeof location !== "undefined" && location.hostname.startsWith("nightly.");

/** The changelog, one section per release; the unreleased notes show only where they already run. */
export function WhatsNewScreen() {
  const { lang, t } = useTranslation();
  const { config } = useAtomValue(platformAtom);
  const showUnreleased = config.isDev || onNightlyHost();
  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(normalizeLocale(lang), { dateStyle: "long" }),
    [lang],
  );
  const releases = RELEASES.filter(
    (release) =>
      (release.version !== null || showUnreleased) &&
      changelogNotesFor(release, lang).length > 0,
  );
  return (
    <AppScreen route={{ kind: "settingsWhatsNew" }}>
      <Stack gap="$xl">
        {releases.map((release) => (
          <Stack key={release.version ?? "unreleased"} gap="$sm">
            <Row gap="$sm" alignItems="center">
              <Text variant="title">
                {release.version ?? t("whatsNewUnreleased")}
              </Text>
              {release.version === config.appVersion ? (
                <Pill size="sm" tone="accent" label={t("whatsNewInstalled")} />
              ) : null}
              <Stack flex={1} />
              {release.date ? (
                <Text variant="caption" color="$colorMuted">
                  {dateFormatter.format(new Date(`${release.date}T00:00:00`))}
                </Text>
              ) : null}
            </Row>
            <Section grouped>
              <Stack gap="$sm" paddingVertical="$sm">
                {changelogNotesFor(release, lang).map((note) => (
                  <Row key={note} gap="$sm" alignItems="flex-start">
                    <Text color="$colorMuted">•</Text>
                    <Text flex={1}>{note}</Text>
                  </Row>
                ))}
              </Stack>
            </Section>
          </Stack>
        ))}
      </Stack>
    </AppScreen>
  );
}
