import { LANGUAGES } from "@linky-fit/linky-core/i18n/languageLabels";
import { toggleDisplayCurrency } from "@linky-fit/linky-core/lib/displayCurrenciesSetting";
import { useDisplaySettings } from "@linky-fit/linky-core/react/settings/useDeviceSettings";
import { useSetLang } from "@linky-fit/linky-core/react/useTranslation";
import { loadedDisplayCurrenciesAtom } from "@linky-fit/linky-core/state/shell/displayPrefs";
import * as Disp from "@linky-fit/linky-core/utils/displayAmounts";
import * as Color from "../colorMode";
import * as S from "./shared";

const { ListRow, LoadingState, Pill, Row, Section, Stack, Text } = S.UI;
const { useAtom, useAtomValue } = S.LReact;
const MODES: ReadonlyArray<Color.ColorModePreference> = [
  "auto",
  "light",
  "dark",
];

function picker<V extends string>(
  kind: "settingsLanguage" | "settingsAppearance",
  pfx: string,
  val: V,
  opts: ReadonlyArray<readonly [V, string]>,
  onSel: (v: V) => void,
) {
  return (
    <S.AppScreen route={{ kind }}>
      <Section grouped>
        {opts.map(([v, title]) => (
          <ListRow
            key={v}
            title={title}
            testID={`${pfx}-${v}`}
            selected={val === v}
            onPress={() => onSel(v)}
            chevron={false}
          />
        ))}
      </Section>
    </S.AppScreen>
  );
}

export function LanguageScreen() {
  const { lang, t } = S.useTranslation();
  return picker(
    "settingsLanguage",
    "language",
    lang,
    LANGUAGES.map((l) => [l.value, t(l.key)]),
    useSetLang(),
  );
}

export function AppearanceScreen() {
  const { t } = S.useTranslation();
  const [pref, setPref] = useAtom(Color.colorModePreferenceAtom);
  return picker(
    "settingsAppearance",
    "appearance",
    pref,
    MODES.map((o) => [o, t(Color.COLOR_MODE_PREFERENCES[o].label)]),
    setPref,
  );
}

export function UnitsScreen() {
  const { t } = S.useTranslation();
  const stored = useAtomValue(loadedDisplayCurrenciesAtom);
  return (
    <S.AppScreen route={{ kind: "settingsUnits" }}>
      {stored === undefined ? (
        <LoadingState label={t("loading")} />
      ) : (
        <UnitsBody stored={stored} />
      )}
    </S.AppScreen>
  );
}

function UnitsBody({ stored }: { stored: Disp.DisplayCurrency[] }) {
  const { lang, t } = S.useTranslation();
  const s = useDisplaySettings();
  const [shown, setShown] = S.useSyncedValue(
    stored,
    s.setAllowedDisplayCurrencies,
  );
  const allowed = shown ?? stored;
  const toggle = (c: Disp.DisplayCurrency) => {
    const next = toggleDisplayCurrency([...allowed], c);
    if (next.join() !== allowed.join()) setShown(next);
  };
  const decSw = S.sw(
    t("decimalInput"),
    s.decimalAmountInputEnabled,
    s.toggleDecimalAmountInput,
  );
  return (
    <Stack gap="$lg">
      <Stack gap="$sm">
        <Section grouped>
          {Disp.DISPLAY_CURRENCIES.map((c) => {
            const on = allowed.includes(c);
            const raw = Disp.getDisplayUnitLabel(c, lang);
            const lbl = c === "hidden" ? `${t("unitHidden")} (${raw})` : raw;
            const title = (
              <Row gap="$sm">
                <Text>{lbl}</Text>
                {s.displayCurrency === c ? (
                  <Pill size="sm" label={t("unitCurrent")} />
                ) : null}
              </Row>
            );
            const trail = S.sw(
              `${t("unit")} ${lbl}`,
              on,
              () => toggle(c),
              on && allowed.length <= 1,
            );
            return (
              <ListRow
                key={c}
                testID={`unit-${c}`}
                title={title}
                trailing={trail}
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
          trailing={decSw}
        />
      </Section>
    </Stack>
  );
}
