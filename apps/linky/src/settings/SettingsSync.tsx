import { useAppPreferences } from "@linky-fit/linky-core/react/settings/useAppPreferences";
import { useDisplayCurrencyGuard } from "@linky-fit/linky-core/react/settings/useDeviceSettings";

export function SettingsSync() {
  useDisplayCurrencyGuard();
  useAppPreferences();
  return null;
}
