import type { Translate } from "@linky-fit/linky-core/i18n/index";
import type { UseBeacon } from "@linky-fit/linky-core/react/beacon/useBeacon";

/** The notice under the switch, for each state the beacon can be in. */
export const beaconStatusText = (
  { enabled, permission, status, keyCount }: UseBeacon,
  t: Translate,
): string => {
  if (!enabled) return t("beaconStatusOff");
  if (permission !== "granted") return t("beaconStatusPermissionNeeded");
  if (!status.bluetoothOn || status.error === "bluetooth_unavailable")
    return t("beaconStatusBluetoothOff");
  if (!status.running || status.error?.startsWith("advertise_failed_"))
    return t("beaconStatusNotBroadcasting");
  return keyCount === 1
    ? t("beaconStatusBroadcastingOne")
    : t("beaconStatusBroadcastingOther").replace("{count}", String(keyCount));
};
