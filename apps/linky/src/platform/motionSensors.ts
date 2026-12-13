import {
  STANDARD_GRAVITY,
  type SubscribeGravityY,
} from "@linky-fit/linky-core/lib/topDownTilt";
import { browserDevicePlatform } from "./device.web";

const finite = (v: number | null | undefined) =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

export const subscribeGravityY: SubscribeGravityY = (listener) => {
  if (typeof window === "undefined") return () => {};
  const onMotion = (e: DeviceMotionEvent) => {
    const y = finite(e.accelerationIncludingGravity?.y);
    if (y !== null) listener(y);
  };
  const onOrient = (e: DeviceOrientationEvent) => {
    const beta = finite(e.beta);
    if (beta !== null)
      listener(Math.sin((beta * Math.PI) / 180) * STANDARD_GRAVITY);
  };
  window.addEventListener("devicemotion", onMotion, { passive: true });
  window.addEventListener("deviceorientation", onOrient, { passive: true });
  return () => {
    window.removeEventListener("devicemotion", onMotion);
    window.removeEventListener("deviceorientation", onOrient);
  };
};

export const supportsDeviceMotion = (): boolean => {
  if (
    typeof window === "undefined" ||
    (typeof DeviceMotionEvent === "undefined" &&
      typeof DeviceOrientationEvent === "undefined")
  )
    return false;
  if (typeof navigator !== "undefined" && navigator.maxTouchPoints > 0)
    return true;
  try {
    if (window.matchMedia("(any-pointer: coarse)").matches) return true;
  } catch {
    // ignore
  }
  const d = browserDevicePlatform();
  return d === "android" || d === "iphone" || d === "ipad";
};

export const requestDeviceMotionPermission = async (): Promise<boolean> => {
  const req =
    typeof DeviceMotionEvent !== "undefined"
      ? Reflect.get(DeviceMotionEvent, "requestPermission")
      : null;
  if (typeof req !== "function") return true;
  try {
    return (await Reflect.apply(req, DeviceMotionEvent, [])) === "granted";
  } catch {
    return false;
  }
};

export const useMotionSensorsAllowed = (): boolean => true;
