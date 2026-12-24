import React from "react";
import { Platform } from "react-native";
import { openSettings } from "../platform/openSettings";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import type { PushRegistrationResult } from "./pushServer";

/** What the switch calls in the app's push registration, the native shell's included. */
export interface PushSettingOps {
  readonly arePushNotificationsDisabledByUser: () => boolean;
  readonly hasNativePushRegistrationForIdentity?: (
    currentNsec: string,
  ) => Promise<boolean>;
  readonly registerPushNotifications: (
    currentNsec: string,
  ) => Promise<PushRegistrationResult>;
  readonly requestNotificationPermission: () => Promise<boolean>;
  readonly setPushNotificationsDisabledByUser: (disabled: boolean) => void;
  readonly unregisterPushNotifications: (
    currentNsec: string,
  ) => Promise<boolean>;
}

export interface PushSettingPlatform {
  /** The phone's notification permission; null on the web. */
  readonly nativePermissionState: (() => Promise<string | null>) | null;
  readonly load: () => Promise<PushSettingOps>;
}

export interface PushNotificationsSetting {
  enabled: boolean;
  isBusy: boolean;
  /** Resolves with the resulting state; toasts explain a failed change. */
  setEnabled: (enabled: boolean) => Promise<boolean>;
}

const isWebPushSupported = (): boolean =>
  "Notification" in window &&
  "serviceWorker" in navigator &&
  "PushManager" in window;

const readPushNotificationsEnabled = async (
  platform: PushSettingPlatform,
  currentNsec: string | null,
): Promise<boolean> => {
  const {
    arePushNotificationsDisabledByUser,
    hasNativePushRegistrationForIdentity,
  } = await platform.load();
  if (arePushNotificationsDisabledByUser()) return false;

  if (platform.nativePermissionState) {
    const permissionGranted =
      (await platform.nativePermissionState()) === "granted";
    const registrationStored =
      currentNsec && hasNativePushRegistrationForIdentity
        ? await hasNativePushRegistrationForIdentity(currentNsec)
        : false;
    return permissionGranted && registrationStored;
  }

  if (!isWebPushSupported() || Notification.permission !== "granted")
    return false;

  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = registration
    ? await registration.pushManager.getSubscription()
    : null;
  return subscription !== null;
};

/** The notifications switch: its state, read from the registration, and the change the user asks for. */
export const usePushNotificationsSetting = (
  platform: PushSettingPlatform,
): PushNotificationsSetting => {
  const currentNsec = useAtomValue(currentNsecAtom);
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const [enabled, setEnabledState] = React.useState(false);
  const [isBusy, setIsBusy] = React.useState(false);

  React.useEffect(() => {
    let isActive = true;
    void readPushNotificationsEnabled(platform, currentNsec)
      .catch(() => false)
      .then((value) => {
        if (isActive) setEnabledState(value);
      });
    return () => {
      isActive = false;
    };
  }, [currentNsec, platform]);

  const setEnabled = React.useCallback(
    async (nextEnabled: boolean): Promise<boolean> => {
      if (!currentNsec) {
        pushToast(t("notificationsNotLoggedIn"));
        return false;
      }

      setIsBusy(true);
      try {
        const {
          registerPushNotifications,
          requestNotificationPermission,
          setPushNotificationsDisabledByUser,
          unregisterPushNotifications,
        } = await platform.load();

        if (nextEnabled) {
          if (!platform.nativePermissionState && !isWebPushSupported()) {
            pushToast(t("notificationsUnsupported"));
            return false;
          }
          if (Platform.OS !== "ios") pushToast(t("notificationsRegistering"));
          const permissionGranted = await requestNotificationPermission();
          if (!permissionGranted) {
            setPushNotificationsDisabledByUser(true);
            if (Platform.OS === "ios")
              pushToast(t("notificationsDeniedIos"), {
                actions: [{ label: t("settings"), onClick: openSettings }],
              });
            else pushToast(t("notificationsDenied"));
            return false;
          }

          if (Platform.OS === "ios") pushToast(t("notificationsRegistering"));
          const result = await registerPushNotifications(currentNsec);
          if (!result.success) {
            setPushNotificationsDisabledByUser(true);
            pushToast(
              t(
                result.reason === "push_unavailable"
                  ? "notificationsUnavailable"
                  : "notificationsEnableError",
              ),
            );
            return false;
          }
          setPushNotificationsDisabledByUser(false);
          setEnabledState(true);
          pushToast(t("notificationsRegistered"));
          return true;
        }

        const disabled = await unregisterPushNotifications(currentNsec);
        if (!disabled) {
          pushToast(t("notificationsDisableError"));
          return true;
        }
        setEnabledState(false);
        pushToast(t("notificationsDisabled"));
        return false;
      } catch {
        pushToast(
          t(
            nextEnabled
              ? "notificationsEnableError"
              : "notificationsDisableError",
          ),
        );
        return enabled;
      } finally {
        setIsBusy(false);
      }
    },
    [currentNsec, enabled, platform, pushToast, t],
  );

  return { enabled, isBusy, setEnabled };
};
