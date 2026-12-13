import * as CL from "@linky-fit/linky-core/lib/changelog";
import { normalizeLocale } from "@linky-fit/linky-core/utils/formatting";
import Constants from "expo-constants";
import { useMemo } from "react";
import { isNightlyBuild } from "../platform/buildInfo";
import * as S from "./shared";

const { Pill, Row, Section, Stack, Text } = S.UI;
const raw = Constants.expoConfig?.extra?.changelog;
const RELEASES = CL.parseChangelog(typeof raw === "string" ? raw : "");

export function WhatsNewScreen() {
  const { lang, t } = S.useTranslation();
  const { config } = S.LReact.useAtomValue(S.platformAtom);
  const showAll = config.isDev || isNightlyBuild();
  const fmt = useMemo(
    () => new Intl.DateTimeFormat(normalizeLocale(lang), { dateStyle: "long" }),
    [lang],
  );
  const shown = RELEASES.filter(
    (r) =>
      (r.version !== null || showAll) &&
      CL.changelogNotesFor(r, lang).length > 0,
  );
  return (
    <S.AppScreen route={{ kind: "settingsWhatsNew" }}>
      <Stack gap="$xl">
        {shown.map((r) => (
          <Stack key={r.version ?? "unreleased"} gap="$sm">
            <Row gap="$sm" alignItems="center">
              <Text variant="title">
                {r.version ?? t("whatsNewUnreleased")}
              </Text>
              {r.version === config.appVersion ? (
                <Pill size="sm" tone="accent" label={t("whatsNewInstalled")} />
              ) : null}
              <Stack flex={1} />
              {r.date ? (
                <Text variant="caption" color="$colorMuted">
                  {fmt.format(new Date(`${r.date}T00:00:00`))}
                </Text>
              ) : null}
            </Row>
            <Section grouped>
              <Stack gap="$sm" paddingVertical="$sm">
                {CL.changelogNotesFor(r, lang).map((n) => (
                  <Row key={n} gap="$sm" alignItems="flex-start">
                    <Text color="$colorMuted">•</Text>
                    <Text flex={1}>{n}</Text>
                  </Row>
                ))}
              </Stack>
            </Section>
          </Stack>
        ))}
      </Stack>
    </S.AppScreen>
  );
}
