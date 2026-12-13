import { useAtomValue } from "@linky-fit/linkstr-react";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { kvSeededAtom } from "@linky-fit/linky-core/state/platform";
import type { ColorMode, IconName } from "@linky-fit/ui";
import { useColorScheme } from "react-native";

export type ColorModePreference = ColorMode | "auto";
const KEY = "linky.color_mode";

export const readColorModePreference = (
  kv: KeyValuePort,
): ColorModePreference => {
  const s = kv.getItem(KEY);
  return s === "light" || s === "dark" ? s : "auto";
};

export const colorModePreferenceAtom = kvSeededAtom<ColorModePreference>(
  readColorModePreference,
  (kv, p) => kv.setItem(KEY, p),
);

export const COLOR_MODE_PREFERENCES = {
  auto: { next: "light", icon: "Monitor", label: "appearanceAuto" },
  light: { next: "dark", icon: "Sun", label: "appearanceLight" },
  dark: { next: "auto", icon: "Moon", label: "appearanceDark" },
} as const satisfies Record<
  ColorModePreference,
  {
    readonly next: ColorModePreference;
    readonly icon: IconName;
    readonly label: I18nKey;
  }
>;

export const useResolvedColorMode = (): ColorMode => {
  const systemMode: ColorMode = useColorScheme() === "dark" ? "dark" : "light";
  const pref = useAtomValue(colorModePreferenceAtom);
  return pref === "auto" ? systemMode : pref;
};
