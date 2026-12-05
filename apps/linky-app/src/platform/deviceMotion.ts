import { supportsBrowserDeviceMotion } from "@linky-fit/linky/platform/deviceMotion.web";
import {
  getTelemetryDevicePlatform,
  isDesktopShell,
  isNativePlatform,
} from "./runtime";

export { requiresDeviceMotionPermission } from "@linky-fit/linky/platform/device.web";
export {
  requestDeviceMotionPermission,
  subscribeBrowserGravityY,
} from "@linky-fit/linky/platform/deviceMotion.web";

/** Whether this device exposes tilt sensors; desktop browsers define DeviceMotionEvent without hardware. */
export const supportsDeviceMotion = (): boolean => {
  if (typeof window === "undefined" || isDesktopShell()) return false;
  if (isNativePlatform()) return true;
  return supportsBrowserDeviceMotion(getTelemetryDevicePlatform);
};
