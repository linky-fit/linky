import {
  isLang,
  type I18nKey,
  type Lang,
} from "@linky-fit/linky-core/i18n/index";
import {
  useSetLang,
  useTranslation,
} from "@linky-fit/linky-core/react/useTranslation";
import { useAtom } from "@linky-fit/linkstr-react";
import {
  IconButton,
  ListRow,
  Row,
  ScrollView,
  Sheet,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useState, type ReactNode } from "react";
import { KeyboardAvoidingView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { COLOR_MODE_PREFERENCES, colorModePreferenceAtom } from "../colorMode";

const LANGUAGE_LABEL_KEYS = {
  cs: "czech",
  de: "german",
  en: "english",
  pt: "portuguese",
  sk: "slovak",
} as const satisfies Record<Lang, I18nKey>;

/** A step's frame: the top bar, its scrolling body and the actions pinned to the bottom. */
export function OnboardingStep({
  onBack,
  showAppearance = false,
  busy = false,
  actions,
  children,
}: {
  readonly onBack?: (() => void) | undefined;
  readonly showAppearance?: boolean;
  readonly busy?: boolean;
  readonly actions: ReactNode;
  readonly children: ReactNode;
}) {
  const { t, lang } = useTranslation();
  const setLang = useSetLang();
  const insets = useSafeAreaInsets();
  const [languagesOpen, setLanguagesOpen] = useState(false);
  const [preference, setPreference] = useAtom(colorModePreferenceAtom);
  const appearance = COLOR_MODE_PREFERENCES[preference];
  const appearanceLabel = `${t("appearance")}: ${t(appearance.label)}`;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <Stack
        flex={1}
        gap="$none"
        backgroundColor="$background"
        paddingTop={insets.top}
        paddingBottom={insets.bottom}
      >
        <Row paddingHorizontal="$lg" paddingVertical="$sm" gap="$xs">
          {onBack ? (
            <IconButton
              icon="ChevronLeft"
              size="sm"
              accessibilityLabel={t("back")}
              onPress={onBack}
              disabled={busy}
            />
          ) : null}
          <Stack flex={1} />
          <IconButton
            icon="Languages"
            size="sm"
            accessibilityLabel={t("language")}
            onPress={() => setLanguagesOpen(true)}
            disabled={busy}
          />
          {showAppearance ? (
            <IconButton
              icon={appearance.icon}
              size="sm"
              accessibilityLabel={appearanceLabel}
              onPress={() => setPreference(appearance.next)}
            />
          ) : null}
        </Row>
        <ScrollView
          flex={1}
          contentContainerStyle={{ flexGrow: 1 }}
          keyboardShouldPersistTaps="handled"
        >
          <Stack
            flexGrow={1}
            justifyContent="center"
            gap="$xl"
            paddingHorizontal="$xl"
            paddingVertical="$xxl"
            width="100%"
            maxWidth="$sheetWidth"
            alignSelf="center"
          >
            {children}
          </Stack>
        </ScrollView>
        <Stack
          gap="$sm"
          paddingHorizontal="$xl"
          paddingTop="$xs"
          paddingBottom="$lg"
          width="100%"
          maxWidth="$sheetWidth"
          alignSelf="center"
        >
          {actions}
        </Stack>
        <Sheet
          open={languagesOpen}
          onOpenChange={setLanguagesOpen}
          title={t("language")}
        >
          {Object.entries(LANGUAGE_LABEL_KEYS).map(([option, labelKey]) => (
            <ListRow
              key={option}
              title={t(labelKey)}
              selected={lang === option}
              chevron={false}
              onPress={() => {
                if (isLang(option)) setLang(option);
                setLanguagesOpen(false);
              }}
            />
          ))}
        </Sheet>
      </Stack>
    </KeyboardAvoidingView>
  );
}

export function StepHeading({
  title,
  hint,
}: {
  readonly title: string;
  readonly hint?: string | undefined;
}) {
  return (
    <Stack gap="$xs">
      <Text variant="heading" textAlign="center">
        {title}
      </Text>
      {hint ? (
        <Text color="$colorMuted" textAlign="center">
          {hint}
        </Text>
      ) : null}
    </Stack>
  );
}
