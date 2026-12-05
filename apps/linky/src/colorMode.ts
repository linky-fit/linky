import { kvSeededAtom } from "@linky-fit/linky-core/state/platform";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import type { ColorMode, IconName } from "@linky-fit/ui";

export type ColorModePreference = ColorMode | "auto";

const COLOR_MODE_STORAGE_KEY = "linky.color_mode";

export const readColorModePreference = (
  kv: KeyValuePort,
): ColorModePreference => {
  const stored = kv.getItem(COLOR_MODE_STORAGE_KEY);
  return stored === "light" || stored === "dark" ? stored : "auto";
};

/** The appearance the user picked on this device; `auto` follows the system. */
export const colorModePreferenceAtom = kvSeededAtom<ColorModePreference>(
  readColorModePreference,
  (kv, preference) => kv.setItem(COLOR_MODE_STORAGE_KEY, preference),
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
