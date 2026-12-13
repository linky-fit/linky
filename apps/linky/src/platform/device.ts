import {
  STANDARD_GRAVITY,
  type SubscribeGravityY,
} from "@linky-fit/linky-core/lib/misc";
import { deriveNostrKeysFromSlip39 } from "@linky-fit/linky-core/utils";
import { useSyncExternalStore } from "react";
import {
  browserDevicePlatform,
  getPageOrBrowserLanguage,
} from "./browserStorage.web";
export const formattingLanguage = getPageOrBrowserLanguage;
export const deviceLanguage = getPageOrBrowserLanguage;
export const showAppLanguage = (lang: string): void => {
  const root = document.documentElement;
  root.lang = lang;
  root.setAttribute("translate", "no");
  root.classList.add("notranslate");
};
export const liftHaptic = (): void => {};
export const replyArmHaptic = (): void => {};
export const selectionHaptic = (): void => {};
export const leaveApp = async (url: string): Promise<void> =>
  globalThis.location.assign(url);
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
export const restartApp = (): void => globalThis.location.reload();
const subscribeScreenOrientation = (onChange: () => void): (() => void) => {
  window.screen.orientation?.addEventListener("change", onChange);
  return () =>
    window.screen.orientation?.removeEventListener("change", onChange);
};
export const useScreenUpsideDown = (): boolean =>
  useSyncExternalStore(
    subscribeScreenOrientation,
    () => window.screen.orientation?.angle === 180,
    () => false,
  );
interface PasswordCredentialCtor {
  new (data: { id: string; name?: string; password: string }): Credential;
}
export type PasswordManagerSaveResult = "failed" | "saved" | "unsupported";
const isCtor = (v: unknown): v is PasswordCredentialCtor =>
  typeof v === "function";
export const triggerPasswordManagerSeedSave = async ({
  displayName,
  password,
}: {
  displayName: string;
  password: string;
}): Promise<PasswordManagerSaveResult> => {
  const Ctor = Reflect.get(globalThis, "PasswordCredential");
  if (
    typeof window === "undefined" ||
    typeof navigator === "undefined" ||
    globalThis.isSecureContext !== true ||
    !isCtor(Ctor) ||
    !navigator.credentials?.store
  )
    return "unsupported";
  const [pw, name] = [password.trim(), displayName.trim()];
  if (!pw) return "failed";
  try {
    const id = await deriveNostrKeysFromSlip39(pw);
    if (!id) return "failed";
    await navigator.credentials.store(
      new Ctor({
        id: `linky.seed:${id.npub}`,
        ...(name ? { name } : {}),
        password: pw,
      }),
    );
    return "saved";
  } catch {
    return "failed";
  }
};
export const saveSeedInPasswordManager = triggerPasswordManagerSeedSave;
export const runsWhileHidden = true;
export const subscribeWakeups = (wake: () => void): (() => void) => {
  const onVisible = () => document.visibilityState === "visible" && wake();
  window.addEventListener("online", wake);
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    window.removeEventListener("online", wake);
    document.removeEventListener("visibilitychange", onVisible);
  };
};
