import { useAtomValue } from "@linky-fit/linkstr-react";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
import React from "react";
import type { PushRegistrationResult } from "./pushServer";

export interface PushSettingOps {
  readonly arePushNotificationsDisabledByUser: () => boolean;
  readonly isEnabled: (nsec: string | null) => Promise<boolean>;
  readonly registerPushNotifications: (
    currentNsec: string,
  ) => Promise<PushRegistrationResult>;
  readonly requestNotificationPermission: () => Promise<boolean>;
  readonly setPushNotificationsDisabledByUser: (disabled: boolean) => void;
  readonly unregisterPushNotifications: (
    currentNsec: string,
  ) => Promise<boolean>;
}

export interface PushNotificationsSetting {
  enabled: boolean;
  isBusy: boolean;
  setEnabled: (enabled: boolean) => Promise<boolean>;
}

export const usePushNotificationsSetting = (
  ops: PushSettingOps,
): PushNotificationsSetting => {
  const currentNsec = useAtomValue(currentNsecAtom);
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const [enabled, setEnabledState] = React.useState(false);
  const [isBusy, setIsBusy] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    const check = async () =>
      !ops.arePushNotificationsDisabledByUser() &&
      (await ops.isEnabled(currentNsec));
    void check()
      .catch(() => false)
      .then((v) => active && setEnabledState(v));
    return () => {
      active = false;
    };
  }, [currentNsec, ops]);

  const setEnabled = React.useCallback(
    async (next: boolean): Promise<boolean> => {
      if (!currentNsec)
        return (pushToast(t("notificationsNotLoggedIn")), false);
      setIsBusy(true);
      try {
        if (!next) {
          if (!(await ops.unregisterPushNotifications(currentNsec)))
            return (pushToast(t("notificationsDisableError")), true);
          setEnabledState(false);
          pushToast(t("notificationsDisabled"));
          return false;
        }
        pushToast(t("notificationsRegistering"));
        if (!(await ops.requestNotificationPermission())) {
          ops.setPushNotificationsDisabledByUser(true);
          pushToast(t("notificationsDenied"));
          return false;
        }
        const res = await ops.registerPushNotifications(currentNsec);
        if (!res.success) {
          ops.setPushNotificationsDisabledByUser(true);
          pushToast(
            res.reason === "no_push_distributor"
              ? t("notificationsNoPushDistributor")
              : (res.error ?? t("notificationsError")),
          );
          return false;
        }
        ops.setPushNotificationsDisabledByUser(false);
        setEnabledState(true);
        pushToast(t("notificationsRegistered"));
        return true;
      } catch {
        pushToast(t("notificationsError"));
        return enabled;
      } finally {
        setIsBusy(false);
      }
    },
    [currentNsec, enabled, ops, pushToast, t],
  );

  return { enabled, isBusy, setEnabled };
};
