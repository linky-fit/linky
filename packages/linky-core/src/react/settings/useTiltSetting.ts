import { RegistryContext, useAtom } from "@linky-fit/linkstr-react";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
import {
  motionPermissionPendingAtom,
  showProfileQrOnTiltAtom,
} from "../../state/shell/devicePrefs";

/** The tilt setting; turning it on first asks `requestMotionPermission`, which a user gesture must call on iOS Safari. */
export const useTiltSetting = (
  requestMotionPermission: () => Promise<boolean>,
) => {
  const registry = React.useContext(RegistryContext);
  const [showProfileQrOnTiltEnabled, setEnabled] = useAtom(
    showProfileQrOnTiltAtom,
  );
  const toggleShowProfileQrOnTilt = React.useCallback(async () => {
    if (registry.get(motionPermissionPendingAtom)) return;
    registry.set(motionPermissionPendingAtom, true);
    const enabled = showProfileQrOnTiltEnabled
      ? false
      : await requestMotionPermission();
    setEnabled(enabled);
    registry.set(motionPermissionPendingAtom, false);
    reportAppLog({
      tag: "profileShare.tiltSettingChanged",
      summary: enabled
        ? "Tilt to show profile enabled"
        : "Tilt to show profile disabled",
      payload: {
        enabled,
        permissionGranted: showProfileQrOnTiltEnabled ? null : enabled,
      },
    });
  }, [
    registry,
    requestMotionPermission,
    setEnabled,
    showProfileQrOnTiltEnabled,
  ]);
  return { showProfileQrOnTiltEnabled, toggleShowProfileQrOnTilt };
};
