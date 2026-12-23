import type { PushToast } from "@linky-fit/linky-core/state/shell/toasts";
import { en } from "@linky-fit/linky-core/i18n/en";
import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import type { PushRegistrationResult } from "./pushServer";
import {
  usePushNotificationsSetting,
  type PushNotificationsSetting,
  type PushSettingPlatform,
} from "./usePushNotificationsSetting";

const pushToast = vi.hoisted(() => vi.fn<PushToast>(() => () => {}));
vi.mock("@linky-fit/linky-core/react/shell", async () => {
  const { shellHooksMock } = await import("../../test/shellHooks");
  return shellHooksMock({ pushToast });
});
vi.mock("@linky-fit/linky-core/react/useTranslation", () => ({
  useTranslation: () => ({ lang: "en", t: (key: keyof typeof en) => en[key] }),
}));

const switchOn = async (
  {
    granted = true,
    register = async () => ({ success: true }),
  }: {
    readonly granted?: boolean;
    readonly register?: () => Promise<PushRegistrationResult>;
  },
  nativePermissionState: PushSettingPlatform["nativePermissionState"] = null,
) => {
  const setDisabledByUser = vi.fn<(disabled: boolean) => void>();
  const platform: PushSettingPlatform = {
    nativePermissionState,
    load: async () => ({
      arePushNotificationsDisabledByUser: () => true,
      registerPushNotifications: register,
      requestNotificationPermission: async () => granted,
      setPushNotificationsDisabledByUser: setDisabledByUser,
      unregisterPushNotifications: async () => true,
    }),
  };
  let setting: PushNotificationsSetting | undefined;
  const Probe = () => {
    const current = usePushNotificationsSetting(platform);
    useEffect(() => {
      setting = current;
    });
    return null;
  };
  await render(<Probe />);
  await act(async () => {
    await setting?.setEnabled(true);
  });
  return { enabled: setting?.enabled, setDisabledByUser };
};

describe("turning notifications on", () => {
  beforeEach(() => {
    pushToast.mockClear();
    vi.stubGlobal("Notification", { permission: "default" });
    vi.stubGlobal("PushManager", {});
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {},
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "serviceWorker");
  });

  it("shows translated copy instead of the raw error", async () => {
    const { enabled, setDisabledByUser } = await switchOn({
      register: async () => ({ success: false, error: "HTTP 500: raw" }),
    });
    expect(pushToast).toHaveBeenLastCalledWith(en.notificationsEnableError);
    expect(enabled).toBe(false);
    expect(setDisabledByUser).toHaveBeenLastCalledWith(true);
  });

  it("shows the same copy when the registration throws", async () => {
    await switchOn({ register: () => Promise.reject(new Error("raw")) });
    expect(pushToast).toHaveBeenLastCalledWith(en.notificationsEnableError);
  });

  it("says when the phone has no push", async () => {
    await switchOn(
      {
        register: async () => ({ success: false, reason: "push_unavailable" }),
      },
      async () => "granted",
    );
    expect(pushToast).toHaveBeenLastCalledWith(en.notificationsUnavailable);
  });

  it("points a refused permission to the settings", async () => {
    await switchOn({ granted: false });
    expect(pushToast).toHaveBeenLastCalledWith(en.notificationsDenied);
  });

  it("does not blame the permission in a browser without Web Push", async () => {
    vi.stubGlobal("Notification", undefined);
    Reflect.deleteProperty(window, "Notification");
    await switchOn({ granted: false });
    expect(pushToast.mock.calls).toEqual([[en.notificationsUnsupported]]);
  });
});
