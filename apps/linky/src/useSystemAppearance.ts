import { useLayoutEffect } from "react";
import { Appearance, Platform } from "react-native";
import type { ColorModePreference } from "./colorMode";

/** Gives the parts iOS draws itself (keyboard, date picker, menus) the appearance picked in Linky. */
export const useSystemAppearance = (preference: ColorModePreference) =>
  useLayoutEffect(() => {
    if (Platform.OS === "ios") Appearance.setColorScheme(preference);
  }, [preference]);
