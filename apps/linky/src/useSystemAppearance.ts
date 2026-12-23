import { useLayoutEffect } from "react";
import { Appearance, Platform } from "react-native";
import type { ColorModePreference } from "./colorMode";

/** Gives the parts iOS draws itself (status bar, keyboard, date picker) the appearance picked in Linky. */
export const useSystemAppearance = (preference: ColorModePreference) =>
  useLayoutEffect(() => {
    if (Platform.OS === "ios") Appearance.setColorScheme(preference);
  }, [preference]);
