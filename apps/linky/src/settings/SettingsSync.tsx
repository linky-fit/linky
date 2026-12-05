import { useAppPreferences } from "@linky-fit/linky-core/react/settings/useAppPreferences";
import { useDisplayCurrencyGuard } from "@linky-fit/linky-core/react/settings/useDeviceSettings";

/** The signed-in shell's settings upkeep: the display currency stays enabled and the device keeps the synced list. */
export function SettingsSync() {
  useDisplayCurrencyGuard();
  useAppPreferences();
  return null;
}
