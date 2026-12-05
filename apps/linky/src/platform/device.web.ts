import {
  detectTelemetryEnvironment,
  type TelemetryEnvironmentFacts,
} from "@linky-fit/linkstr";
import type { TelemetryDeviceFacts } from "@linky-fit/linky-core/platform/ports";

export const requiresDeviceMotionPermission = (): boolean =>
  typeof DeviceMotionEvent !== "undefined" &&
  typeof Reflect.get(DeviceMotionEvent, "requestPermission") === "function";

const matchesStandaloneDisplayMode = (): boolean => {
  try {
    return window.matchMedia("(display-mode: standalone)").matches;
  } catch {
    return false;
  }
};

const pageHost = (): string | null => {
  if (typeof window === "undefined") return null;
  const host = window.location.host.trim().toLowerCase();
  return host ? host.slice(0, 255) : null;
};

/** The page's telemetry facts; `nativePlatform` names the shell hosting the page, if any. */
export const browserTelemetryFacts = (
  nativePlatform: TelemetryEnvironmentFacts["nativePlatform"] = null,
): TelemetryDeviceFacts => {
  const browserNavigator = typeof navigator === "undefined" ? null : navigator;
  return {
    appHost: pageHost(),
    ...detectTelemetryEnvironment({
      userAgent: browserNavigator?.userAgent ?? "",
      maxTouchPoints:
        typeof browserNavigator?.maxTouchPoints === "number"
          ? browserNavigator.maxTouchPoints
          : 0,
      displayModeStandalone:
        typeof window !== "undefined" && matchesStandaloneDisplayMode(),
      navigatorStandalone:
        Reflect.get(browserNavigator ?? {}, "standalone") === true,
      nativePlatform,
    }),
  };
};
