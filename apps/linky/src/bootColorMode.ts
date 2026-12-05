import { readColorModePreference, type ColorModePreference } from "./colorMode";
import { localStorageKv } from "./platform/browserStorage.web";

/** The appearance picked on this device, read before boot, as the page's inline script painted it. */
export const bootColorModePreference = (): ColorModePreference =>
  readColorModePreference(localStorageKv);
