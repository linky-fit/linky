export type DevicePlatform =
  | "android"
  | "iphone"
  | "ipad"
  | "linux"
  | "mac"
  | "windows"
  | "unknown";

export const requiresDeviceMotionPermission = (): boolean =>
  typeof DeviceMotionEvent !== "undefined" &&
  typeof Reflect.get(DeviceMotionEvent, "requestPermission") === "function";

/** The device the page runs on, from the browser's user agent. */
export const browserDevicePlatform = (): DevicePlatform => {
  if (typeof navigator === "undefined") return "unknown";
  const userAgent = navigator.userAgent.toLowerCase();
  if (userAgent.includes("android")) return "android";
  if (userAgent.includes("iphone") || userAgent.includes("ipod"))
    return "iphone";
  if (userAgent.includes("ipad")) return "ipad";
  // iPadOS Safari reports a desktop Macintosh user agent; touch support tells it apart.
  if (userAgent.includes("macintosh") && navigator.maxTouchPoints > 1)
    return "ipad";
  if (userAgent.includes("macintosh") || userAgent.includes("mac os x"))
    return "mac";
  if (userAgent.includes("windows")) return "windows";
  if (userAgent.includes("linux") || userAgent.includes("x11")) return "linux";
  return "unknown";
};
