import { useAtomValue } from "@linky-fit/linkstr-react";
import type { ColorMode } from "@linky-fit/ui";
import { useColorScheme } from "react-native";
import { colorModePreferenceAtom } from "./colorMode";

/** The active color mode after resolving `auto` against the OS appearance. */
export const useResolvedColorMode = (): ColorMode => {
  const systemMode: ColorMode = useColorScheme() === "dark" ? "dark" : "light";
  const preference = useAtomValue(colorModePreferenceAtom);
  return preference === "auto" ? systemMode : preference;
};
