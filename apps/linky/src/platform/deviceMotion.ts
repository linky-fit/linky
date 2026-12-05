import {
  requestDeviceMotionPermission,
  subscribeBrowserGravityY,
  supportsBrowserDeviceMotion,
} from "./deviceMotion.web";

export { requestDeviceMotionPermission };

export const subscribeGravityY = subscribeBrowserGravityY;

/** Whether this device has tilt sensors to read. */
export const supportsDeviceMotion = (): boolean =>
  supportsBrowserDeviceMotion();
