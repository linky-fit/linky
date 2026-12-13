import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import {
  INSTALL_PWA_DISMISS_COOLDOWN_MS,
  INSTALL_PWA_DISMISSED_AT_MS_STORAGE_KEY,
  INSTALL_PWA_FIRST_SHOW_DELAY_MS,
} from "@linky-fit/linky-core/utils/constants";
import type { IconName } from "@linky-fit/ui";
import React from "react";
import { safeLocalStorageGet, safeLocalStorageSet } from "./browserStorage.web";
import type { DevicePlatform } from "./device.web";

interface PromptEvent extends Event {
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
  prompt(): Promise<void>;
}
export interface InstallPwaDevice {
  readonly native: boolean;
  readonly devicePlatform: () => DevicePlatform;
}

let cachedPrompt: PromptEvent | null = null;
const isPrompt = (e: Event): e is PromptEvent =>
  typeof Reflect.get(e, "prompt") === "function" &&
  Reflect.get(e, "userChoice") != null;
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    if (isPrompt(e)) cachedPrompt = e;
  });
  window.addEventListener("appinstalled", () => (cachedPrompt = null));
}

const isStandalone = () =>
  typeof window !== "undefined" &&
  (Boolean(window.matchMedia?.("(display-mode: standalone)").matches) ||
    Reflect.get(window.navigator, "standalone") === true);

const inCooldown = () => {
  const n = Number.parseInt(
    safeLocalStorageGet(INSTALL_PWA_DISMISSED_AT_MS_STORAGE_KEY) ?? "",
    10,
  );
  return n > 0 && Date.now() - n < INSTALL_PWA_DISMISS_COOLDOWN_MS;
};

export const useInstallPwaBanner = ({
  native,
  devicePlatform,
}: InstallPwaDevice) => {
  const [visible, setVisible] = React.useState(false);
  const [prompting, setPrompting] = React.useState(false);
  const [promptAvailable, setPromptAvailable] = React.useState(
    cachedPrompt !== null,
  );
  const platform = React.useMemo(() => devicePlatform(), [devicePlatform]);
  const isIos = platform === "iphone" || platform === "ipad";
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const isSafari =
    isIos &&
    /safari/i.test(ua) &&
    !/crios|fxios|edgios|opios|duckduckgo/i.test(ua);

  React.useEffect(() => {
    if (
      typeof window === "undefined" ||
      native ||
      isStandalone() ||
      !(platform === "android" || isIos) ||
      inCooldown()
    )
      return;
    let timer: number | null = null;
    let cancelled = false;
    const schedule = () => {
      if (cancelled || timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        if (!cancelled && !isStandalone() && !inCooldown()) setVisible(true);
      }, INSTALL_PWA_FIRST_SHOW_DELAY_MS);
    };
    const onPrompt = (e: Event) => {
      if (!isPrompt(e)) return;
      setPromptAvailable(true);
      schedule();
    };
    const onInstalled = () => {
      setPromptAvailable(false);
      setVisible(false);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    if (cachedPrompt) schedule();
    const fn = Reflect.get(navigator, "getInstalledRelatedApps");
    void (
      typeof fn === "function"
        ? Promise.resolve(fn.call(navigator)).catch(() => [])
        : Promise.resolve([])
    ).then((apps: unknown) => {
      if (
        Array.isArray(apps) &&
        apps.some((a) => Reflect.get(a, "platform") === "webapp")
      ) {
        cachedPrompt = null;
        onInstalled();
      } else schedule();
    });
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [native, platform, isIos]);

  const dismiss = React.useCallback(() => {
    safeLocalStorageSet(
      INSTALL_PWA_DISMISSED_AT_MS_STORAGE_KEY,
      String(Date.now()),
    );
    setVisible(false);
  }, []);

  const install = React.useCallback(async () => {
    const p = cachedPrompt;
    if (!p) return;
    setPrompting(true);
    try {
      await p.prompt();
      const { outcome } = await p.userChoice;
      cachedPrompt = null;
      setPromptAvailable(false);
      if (outcome === "accepted") setVisible(false);
      else dismiss();
    } catch {
      // ignore
    } finally {
      setPrompting(false);
    }
  }, [dismiss]);

  const canPromptNative = !isIos && promptAvailable;
  const intro: I18nKey = isIos
    ? isSafari
      ? "installPwaIntroIos"
      : "installPwaIntroIosOtherBrowser"
    : canPromptNative
      ? "installPwaIntroAndroidPrompt"
      : "installPwaIntroAndroidManual";
  const steps: Array<{ icon: IconName; text: I18nKey }> = isIos
    ? [
        ...(isSafari
          ? []
          : [
              {
                icon: "Compass" as const,
                text: "installPwaStepIosOpenSafari" as const,
              },
            ]),
        { icon: "Share2", text: "installPwaStepIosShare" },
        { icon: "SquarePlus", text: "installPwaStepIosAdd" },
      ]
    : [
        { icon: "EllipsisVertical", text: "installPwaStepAndroidMenu" },
        { icon: "SquarePlus", text: "installPwaStepAndroidAdd" },
      ];

  return {
    visible,
    prompting,
    canPromptNative,
    intro,
    steps,
    appDomain:
      (typeof window !== "undefined" && window.location.hostname) ||
      "app.linky.fit",
    install,
    dismiss,
  };
};
