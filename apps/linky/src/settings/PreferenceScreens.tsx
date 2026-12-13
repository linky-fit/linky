import { showNewGroupConversationAtom } from "@linky-fit/linky-core/state/shell/devicePrefs";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import { LANGUAGES } from "@linky-fit/linky-core/i18n/languageLabels";
import { toggleDisplayCurrency } from "@linky-fit/linky-core/lib/displayCurrenciesSetting";
import { useDisplaySettings } from "@linky-fit/linky-core/react/settings/useDeviceSettings";
import { loadedDisplayCurrenciesAtom } from "@linky-fit/linky-core/state/shell/displayPrefs";
import {
  useSetLang,
  useTranslation,
} from "@linky-fit/linky-core/react/useTranslation";
import {
  DISPLAY_CURRENCIES,
  getDisplayUnitLabel,
  type DisplayCurrency,
} from "@linky-fit/linky-core/utils/displayAmounts";
import {
  ListRow,
  LoadingState,
  Pill,
  Row,
  Section,
  Stack,
  Switch,
  Text,
} from "@linky-fit/ui";
import { ToggleRow } from "./ToggleRow";
import { useSyncedValue } from "./useSyncedValue";
import {
  COLOR_MODE_PREFERENCES,
  colorModePreferenceAtom,
  type ColorModePreference,
} from "../colorMode";
import { AppScreen } from "../navigation/AppScreen";

const COLOR_MODE_ORDER: ReadonlyArray<ColorModePreference> = [
  "auto",
  "light",
  "dark",
];

/** The UI language; the whole app follows a pick at once. */
export function LanguageScreen() {
  const { lang, t } = useTranslation();
  const setLang = useSetLang();
  return (
    <AppScreen route={{ kind: "settingsLanguage" }}>
      <Section grouped>
        {LANGUAGES.map((language) => (
          <ListRow
            key={language.value}
            title={t(language.key)}
            testID={`language-${language.value}`}
            selected={lang === language.value}
            onPress={() => setLang(language.value)}
            chevron={false}
          />
        ))}
      </Section>
    </AppScreen>
  );
}

/** Light, dark, or the system's appearance, kept on this device. */
export function AppearanceScreen() {
  const { t } = useTranslation();
  const [preference, setPreference] = useAtom(colorModePreferenceAtom);
  return (
    <AppScreen route={{ kind: "settingsAppearance" }}>
      <Section grouped>
        {COLOR_MODE_ORDER.map((option) => (
          <ListRow
            key={option}
            title={t(COLOR_MODE_PREFERENCES[option].label)}
            testID={`appearance-${option}`}
            selected={preference === option}
            onPress={() => setPreference(option)}
            chevron={false}
          />
        ))}
      </Section>
    </AppScreen>
  );
}

/** The display currencies the amount toggle cycles through, synced, and the keypad's decimal input. */
export function UnitsScreen() {
  const { t } = useTranslation();
  const stored = useAtomValue(loadedDisplayCurrenciesAtom);
  return (
    <AppScreen route={{ kind: "settingsUnits" }}>
      {stored === undefined ? (
        <LoadingState label={t("loading")} />
      ) : (
        <UnitsBody stored={stored} />
      )}
    </AppScreen>
  );
}

const sameCurrencies = (
  a: ReadonlyArray<DisplayCurrency>,
  b: ReadonlyArray<DisplayCurrency>,
) => a.join() === b.join();

function UnitsBody({ stored }: { readonly stored: DisplayCurrency[] }) {
  const { lang, t } = useTranslation();
  const {
    decimalAmountInputEnabled,
    displayCurrency,
    setAllowedDisplayCurrencies,
    toggleDecimalAmountInput,
  } = useDisplaySettings();
  const [shown, setShown] = useSyncedValue(stored, setAllowedDisplayCurrencies);
  const allowedDisplayCurrencies = shown ?? stored;
  const toggle = (currency: DisplayCurrency) => {
    const next = toggleDisplayCurrency([...allowedDisplayCurrencies], currency);
    if (!sameCurrencies(next, allowedDisplayCurrencies)) setShown(next);
  };
  const unitLabel = (currency: DisplayCurrency) =>
    currency === "hidden"
      ? `${t("unitHidden")} (${getDisplayUnitLabel(currency, lang)})`
      : getDisplayUnitLabel(currency, lang);
  return (
    <Stack gap="$lg">
      <Stack gap="$sm">
        <Section grouped>
          {DISPLAY_CURRENCIES.map((currency) => {
            const enabled = allowedDisplayCurrencies.includes(currency);
            return (
              <ListRow
                key={currency}
                testID={`unit-${currency}`}
                title={
                  <Row gap="$sm">
                    <Text>{unitLabel(currency)}</Text>
                    {displayCurrency === currency ? (
                      <Pill size="sm" label={t("unitCurrent")} />
                    ) : null}
                  </Row>
                }
                trailing={
                  <Switch
                    accessibilityLabel={`${t("unit")} ${unitLabel(currency)}`}
                    value={enabled}
                    disabled={enabled && allowedDisplayCurrencies.length <= 1}
                    onValueChange={() => toggle(currency)}
                  />
                }
              />
            );
          })}
        </Section>
        <Text variant="caption" color="$colorMuted" paddingHorizontal="$md">
          {t("unitManageInfo")}
        </Text>
      </Stack>
      <Section grouped>
        <ListRow
          title={t("decimalInput")}
          testID="unit-decimal-input"
          trailing={
            <Switch
              accessibilityLabel={t("decimalInput")}
              value={decimalAmountInputEnabled}
              onValueChange={toggleDecimalAmountInput}
            />
          }
        />
      </Section>
    </Stack>
  );
}

export function ExperimentalScreen() {
  const { t } = useTranslation();
  const [showCreate, setShowCreate] = useAtom(showNewGroupConversationAtom);
  return (
    <AppScreen route={{ kind: "settingsExperimental" }}>
      <Section grouped>
        <ToggleRow
          icon="Users"
          title={t("createGroupConversations")}
          description={t("groupConversationsHint")}
          value={showCreate}
          onValueChange={(enabled) => {
            setShowCreate(enabled);
            reportAppLog({
              tag: "groupConversations.toggled",
              summary: "Changed visibility of New group conversation",
              payload: { enabled },
            });
          }}
          testID="settings-group-conversations"
        />
      </Section>
    </AppScreen>
  );
}
