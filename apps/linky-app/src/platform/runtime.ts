import { Capacitor } from "@capacitor/core";
import { browserTelemetryFacts } from "@linky-fit/linky/platform/device.web";
import type {
  PaymentTelemetryAppRuntime,
  PaymentTelemetryDevicePlatform,
  TelemetryEnvironmentFacts,
} from "@linky-fit/linkstr";
import type { TelemetryDeviceFacts } from "@linky-fit/linky-core/platform/ports";

export type PlatformTarget = "android" | "ios" | "web";

export const getPlatformTarget = (): PlatformTarget => {
  try {
    const platform = Capacitor.getPlatform();
    if (platform === "android" || platform === "ios") {
      return platform;
    }
  } catch {
    // ignore
  }

  return "web";
};

export const isNativePlatform = (): boolean => {
  try {
    if (Capacitor.isNativePlatform()) {
      return true;
    }
  } catch {
    // ignore
  }

  return getPlatformTarget() !== "web";
};

export const isDesktopShell = (): boolean =>
  typeof window !== "undefined" && window.linkyDesktop !== undefined;

const getNativePlatform = (): TelemetryEnvironmentFacts["nativePlatform"] => {
  const target = getPlatformTarget();
  return target === "web" ? null : target;
};

export const webTelemetryFacts = (): TelemetryDeviceFacts =>
  browserTelemetryFacts(getNativePlatform());

export const getTelemetryAppRuntime = (): PaymentTelemetryAppRuntime =>
  webTelemetryFacts().appRuntime;

export const getTelemetryDevicePlatform = (): PaymentTelemetryDevicePlatform =>
  webTelemetryFacts().devicePlatform;

export const isNightlyOrigin = (): boolean =>
  typeof window !== "undefined" &&
  window.location.hostname.startsWith("nightly.");
