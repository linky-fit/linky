import type { ColorModePreference } from "./colorMode";

/** The phone's key-value table opens with the boot, so its screens follow the system. */
export const bootColorModePreference = (): ColorModePreference => "auto";
