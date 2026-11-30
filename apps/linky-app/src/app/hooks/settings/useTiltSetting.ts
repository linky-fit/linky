import { RegistryContext, useAtom } from "@linky-fit/linkstr-react";
import React from "react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { requestDeviceMotionPermission } from "../../../platform/deviceMotion";
import {
  motionPermissionPendingAtom,
  showProfileQrOnTiltAtom,
} from "@linky-fit/linky-core/state/shell/devicePrefs";

export const useTiltSetting = () => {
  const registry = React.useContext(RegistryContext);
  const [showProfileQrOnTiltEnabled, setEnabled] = useAtom(
    showProfileQrOnTiltAtom,
  );
  const toggleShowProfileQrOnTilt = React.useCallback(async () => {
    if (registry.get(motionPermissionPendingAtom)) return;
    registry.set(motionPermissionPendingAtom, true);
    const enabled = showProfileQrOnTiltEnabled
      ? false
      : await requestDeviceMotionPermission();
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
  }, [registry, setEnabled, showProfileQrOnTiltEnabled]);
  return { showProfileQrOnTiltEnabled, toggleShowProfileQrOnTilt };
};
