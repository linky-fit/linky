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

/** The page keeps its motion listeners while hidden, as the Vite app does. */
export const useMotionSensorsAllowed = (): boolean => true;
