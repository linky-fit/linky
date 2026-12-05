import type { PaymentTelemetryDevicePlatform } from "@linky-fit/linkstr";
import {
  STANDARD_GRAVITY,
  type SubscribeGravityY,
} from "@linky-fit/linky-core/lib/topDownTilt";
import { browserTelemetryFacts } from "./device.web";

const readFiniteNumber = (value: number | null | undefined): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/**
 * Gravity from `devicemotion` where available and from the
 * `deviceorientation` pitch otherwise; listening asks for no permission.
 */
export const subscribeBrowserGravityY: SubscribeGravityY = (listener) => {
  if (typeof window === "undefined") return () => {};
  const onDeviceMotion = (event: DeviceMotionEvent) => {
    const gravityY = readFiniteNumber(event.accelerationIncludingGravity?.y);
    if (gravityY !== null) listener(gravityY);
  };
  const onDeviceOrientation = (event: DeviceOrientationEvent) => {
    const beta = readFiniteNumber(event.beta);
    // beta is the pitch around the device X axis; its sine is the
    // normalized gravity Y component, so both sources agree.
    if (beta !== null)
      listener(Math.sin((beta * Math.PI) / 180) * STANDARD_GRAVITY);
  };
  window.addEventListener("devicemotion", onDeviceMotion, { passive: true });
  window.addEventListener("deviceorientation", onDeviceOrientation, {
    passive: true,
  });
  return () => {
    window.removeEventListener("devicemotion", onDeviceMotion);
    window.removeEventListener("deviceorientation", onDeviceOrientation);
  };
};

/** Whether this browser runs on a device with tilt sensors; desktop browsers define DeviceMotionEvent without hardware. */
export const supportsBrowserDeviceMotion = (
  devicePlatform: () => PaymentTelemetryDevicePlatform = () =>
    browserTelemetryFacts().devicePlatform,
): boolean => {
  if (typeof window === "undefined") return false;
  if (
    typeof DeviceMotionEvent === "undefined" &&
    typeof DeviceOrientationEvent === "undefined"
  ) {
    return false;
  }
  if (typeof navigator !== "undefined" && navigator.maxTouchPoints > 0) {
    return true;
  }
  try {
    if (window.matchMedia("(any-pointer: coarse)").matches) return true;
  } catch {
    // ignore
  }
  const device = devicePlatform();
  return device === "android" || device === "iphone" || device === "ipad";
};

// Call from a user gesture so Safari can show its permission prompt.
export const requestDeviceMotionPermission = async (): Promise<boolean> => {
  if (typeof DeviceMotionEvent === "undefined") return true;
  const request = Reflect.get(DeviceMotionEvent, "requestPermission");
  if (typeof request !== "function") return true;
  try {
    return (await Reflect.apply(request, DeviceMotionEvent, [])) === "granted";
  } catch {
    return false;
  }
};
