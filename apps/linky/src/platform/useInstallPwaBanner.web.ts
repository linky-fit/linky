import type { PaymentTelemetryDevicePlatform } from "@linky-fit/linkstr";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import type { IconName } from "@linky-fit/ui";
import type { TelemetryDeviceFacts } from "@linky-fit/linky-core/platform/ports";
import React from "react";
import {
  INSTALL_PWA_DISMISS_COOLDOWN_MS,
  INSTALL_PWA_DISMISSED_AT_MS_STORAGE_KEY,
  INSTALL_PWA_FIRST_SHOW_DELAY_MS,
} from "@linky-fit/linky-core/utils/constants";
import { safeLocalStorageGet, safeLocalStorageSet } from "./browserStorage.web";

// `beforeinstallprompt` event (Chromium-only). The spec is still draft, so
// declare the bits we need.
interface BeforeInstallPromptEventLike extends Event {
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
  prompt(): Promise<void>;
}

interface InstallStep {
  icon: IconName;
  text: I18nKey;
}

/** Where the page runs: in a native shell, and its telemetry facts. */
export interface InstallPwaDevice {
  readonly native: boolean;
  readonly facts: () => TelemetryDeviceFacts;
}

let cachedInstallPrompt: BeforeInstallPromptEventLike | null = null;
let globalListenersRegistered = false;
const installPromptListeners = new Set<
  (prompt: BeforeInstallPromptEventLike | null) => void
>();

const notifyInstallPromptListeners = (
  prompt: BeforeInstallPromptEventLike | null,
) => {
  cachedInstallPrompt = prompt;
  for (const listener of installPromptListeners) {
    listener(prompt);
  }
};

const isStandaloneDisplay = (): boolean => {
  if (typeof window === "undefined") return false;
  try {
    if (window.matchMedia("(display-mode: standalone)").matches) return true;
  } catch {
    // ignore
  }
  return Reflect.get(window.navigator, "standalone") === true;
};

const getUserAgent = (): string => {
  if (typeof navigator === "undefined") return "";
  return navigator.userAgent;
};

const isMobileBrowser = (platform: PaymentTelemetryDevicePlatform): boolean =>
  platform === "android" || platform === "iphone" || platform === "ipad";

const isIosBrowser = (platform: PaymentTelemetryDevicePlatform): boolean =>
  platform === "iphone" || platform === "ipad";

const isIosSafari = (platform: PaymentTelemetryDevicePlatform): boolean => {
  if (!isIosBrowser(platform)) return false;
  const userAgent = getUserAgent();
  return (
    /safari/i.test(userAgent) &&
    !/crios|fxios|edgios|opios|duckduckgo/i.test(userAgent)
  );
};

const readDismissedAtMs = (): number => {
  const raw = safeLocalStorageGet(INSTALL_PWA_DISMISSED_AT_MS_STORAGE_KEY);
  if (!raw) return 0;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

const isDismissCooldownActive = (): boolean => {
  const dismissedAt = readDismissedAtMs();
  if (dismissedAt <= 0) return false;
  return Date.now() - dismissedAt < INSTALL_PWA_DISMISS_COOLDOWN_MS;
};

const isBeforeInstallPromptEvent = (
  event: Event,
): event is BeforeInstallPromptEventLike => {
  if (typeof Reflect.get(event, "prompt") !== "function") return false;
  const userChoice = Reflect.get(event, "userChoice");
  return userChoice !== undefined && userChoice !== null;
};

const registerGlobalInstallPromptListeners = () => {
  if (globalListenersRegistered) return;
  if (typeof window === "undefined") return;

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    if (!isBeforeInstallPromptEvent(event)) return;
    notifyInstallPromptListeners(event);
  });

  window.addEventListener("appinstalled", () => {
    notifyInstallPromptListeners(null);
  });

  globalListenersRegistered = true;
};

registerGlobalInstallPromptListeners();

const hasInstalledRelatedPwa = async (): Promise<boolean> => {
  if (typeof navigator === "undefined") return false;
  const getInstalledRelatedApps = Reflect.get(
    navigator,
    "getInstalledRelatedApps",
  );
  if (typeof getInstalledRelatedApps !== "function") return false;

  try {
    const apps = await getInstalledRelatedApps.call(navigator);
    if (!Array.isArray(apps)) return false;
    return apps.some((app) => Reflect.get(app, "platform") === "webapp");
  } catch {
    return false;
  }
};

const getInstallAppDomain = (): string => {
  if (typeof window === "undefined") return "app.linky.fit";
  return window.location.hostname || "app.linky.fit";
};

/**
 * The install banner's state, the Vite app's: on a mobile browser outside an
 * installed app it shows a while after the start, with the browser's own
 * install prompt where the browser offers one, and a dismissal keeps it away
 * for a week.
 */
export const useInstallPwaBanner = ({ native, facts }: InstallPwaDevice) => {
  const [visible, setVisible] = React.useState(false);
  const [prompting, setPrompting] = React.useState(false);
  const [promptAvailable, setPromptAvailable] = React.useState(
    cachedInstallPrompt !== null,
  );
  const platform = React.useMemo(() => facts().devicePlatform, [facts]);
  const isIos = React.useMemo(() => isIosBrowser(platform), [platform]);
  const isSafariOnIos = React.useMemo(() => isIosSafari(platform), [platform]);
  const appDomain = React.useMemo(() => getInstallAppDomain(), []);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    if (native) return;
    if (isStandaloneDisplay()) return;
    if (facts().appRuntime === "pwa") return;
    if (!isMobileBrowser(platform)) return;
    if (isDismissCooldownActive()) return;

    let showTimerId: number | null = null;
    let cancelled = false;

    const scheduleShow = () => {
      if (cancelled) return;
      if (showTimerId !== null) return;
      showTimerId = window.setTimeout(() => {
        showTimerId = null;
        if (cancelled) return;
        if (isStandaloneDisplay()) return;
        if (isDismissCooldownActive()) return;
        setVisible(true);
      }, INSTALL_PWA_FIRST_SHOW_DELAY_MS);
    };

    const handleInstallPromptChange = (
      prompt: BeforeInstallPromptEventLike | null,
    ) => {
      setPromptAvailable(prompt !== null);
      if (prompt) {
        scheduleShow();
        return;
      }
      setVisible(false);
    };

    installPromptListeners.add(handleInstallPromptChange);
    handleInstallPromptChange(cachedInstallPrompt);

    // iOS never fires beforeinstallprompt. Some Android browsers also skip it,
    // so mobile visitors still get the manual install path. Chromium can also
    // report a same-scope installed PWA, which lets us suppress this banner.
    void (async () => {
      if (await hasInstalledRelatedPwa()) {
        notifyInstallPromptListeners(null);
        setVisible(false);
        return;
      }
      scheduleShow();
    })();

    return () => {
      cancelled = true;
      if (showTimerId !== null) window.clearTimeout(showTimerId);
      installPromptListeners.delete(handleInstallPromptChange);
    };
  }, [native, facts, platform]);

  const dismiss = React.useCallback(() => {
    safeLocalStorageSet(
      INSTALL_PWA_DISMISSED_AT_MS_STORAGE_KEY,
      String(Date.now()),
    );
    setVisible(false);
  }, []);

  const install = React.useCallback(async () => {
    const deferredPrompt = cachedInstallPrompt;
    if (!deferredPrompt) return;
    setPrompting(true);
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      notifyInstallPromptListeners(null);
      if (outcome === "accepted") {
        setVisible(false);
      } else {
        dismiss();
      }
    } catch {
      // user cancelled or the prompt is no longer valid; keep banner so they
      // can try again if they want
    } finally {
      setPrompting(false);
    }
  }, [dismiss]);

  const canPromptNative = !isIos && promptAvailable;
  const intro: I18nKey = isIos
    ? isSafariOnIos
      ? "installPwaIntroIos"
      : "installPwaIntroIosOtherBrowser"
    : canPromptNative
      ? "installPwaIntroAndroidPrompt"
      : "installPwaIntroAndroidManual";
  const steps: InstallStep[] = isIos
    ? isSafariOnIos
      ? [
          { icon: "Share2", text: "installPwaStepIosShare" },
          { icon: "SquarePlus", text: "installPwaStepIosAdd" },
        ]
      : [
          { icon: "Compass", text: "installPwaStepIosOpenSafari" },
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
    appDomain,
    install,
    dismiss,
  };
};
