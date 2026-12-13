import { identityFromNsec } from "@linky-fit/linkstr";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector/inspector";
import { NonBlankString } from "@linky-fit/linky-core/utils/schema";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import { Option, Schema } from "effect";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { AppState, Platform } from "react-native";
import { pushServerUrl } from "../platform/config";
import { deviceKv } from "../platform/deviceStorage.native";
import * as ps from "./pushServer";
import type { PushRegistrationResult } from "./pushServer";
import type { PushSettingOps } from "./usePushNotificationsSetting";

export const ANDROID_CHANNEL_ID = "linky_messages";
export const PUSHED_NOTIFICATION_TASK = "linky.pushed-notification";

const regStore = ps.makePushRegistrationStore(
  deviceKv,
  "linky.push_native_token",
  "linky.push_native_pubkey",
);
const decodeEas = Schema.decodeUnknownOption(
  Schema.Struct({ projectId: NonBlankString }),
);
const pubLink = (nsec: string) => {
  const pubkey = identityFromNsec(nsec)?.pubkey;
  return pubkey ? { pubkey } : {};
};
const isGranted = (s: Notifications.NotificationPermissionsStatus) =>
  s.granted ||
  s.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;

export const ensureNotificationChannel = async () => {
  if (Platform.OS === "android")
    await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
      name: "Linky",
      importance: Notifications.AndroidImportance.HIGH,
    });
};
export const hasNotificationPermission = async () =>
  isGranted(await Notifications.getPermissionsAsync());
export const requestNotificationPermission = async () => {
  await ensureNotificationChannel();
  const cur = await Notifications.getPermissionsAsync();
  return (
    isGranted(cur) ||
    (cur.canAskAgain &&
      isGranted(await Notifications.requestPermissionsAsync()))
  );
};

const subscribe = async (nsec: string): Promise<PushRegistrationResult> => {
  await ensureNotificationChannel();
  if (!(await hasNotificationPermission()))
    return { success: false, error: "Notification permission not granted" };
  const eas = decodeEas(Constants.expoConfig?.extra?.eas);
  if (Option.isNone(eas))
    return { success: false, error: "The build names no EAS project" };
  const token = await Notifications.getExpoPushTokenAsync({
    projectId: eas.value.projectId,
  })
    .then((r) => r.data)
    .catch((e: unknown) => {
      throw new Error(
        `No push token on this device: ${getUnknownErrorMessage(e, "unknown")}`,
      );
    });
  const { proof } = await ps.proveOwnership(pushServerUrl, nsec, "subscribe");
  const dataOnly =
    Platform.OS === "android" &&
    (await TaskManager.isTaskRegisteredAsync(PUSHED_NOTIFICATION_TASK).catch(
      () => false,
    ));
  const res = await ps.postJson(`${pushServerUrl}/native/subscribe`, {
    cleanupLegacySubscriptions: true,
    installationId: ps.getOrCreatePushInstallationId(deviceKv),
    device: {
      platform: "expo",
      token,
      ...(dataOnly ? { dataOnly: true } : {}),
    },
    recipientPubkeys: [proof.pubkey],
    proofs: [proof],
  });
  if (!res.ok)
    return {
      success: false,
      error: `HTTP ${res.status}: ${await ps.readErrorMessage(res)}`,
    };
  regStore.write(token, proof.pubkey);
  return { success: true };
};

let registering: Promise<PushRegistrationResult> | null = null;
let removals = 0;

export const registerNativePushNotifications = (
  nsec: string,
): Promise<PushRegistrationResult> =>
  (registering ??= subscribe(nsec)
    .catch(
      (e: unknown): PushRegistrationResult => ({
        success: false,
        error: getUnknownErrorMessage(e, "unknown"),
      }),
    )
    .then((r) => {
      if (getInspectorEmissionEnabled())
        reportAppLog({
          tag: "push.nativeRegistered",
          summary: r.success
            ? "native push registered"
            : "native push registration failed",
          links: pubLink(nsec),
          payload: {
            platform: Platform.OS,
            ...(r.success ? {} : { error: r.error ?? "unknown" }),
          },
        });
      return r;
    })
    .finally(() => (registering = null)));

const removeReg = async (nsec: string): Promise<boolean> => {
  await registering;
  const { id: token } = regStore.read();
  const removed =
    token === null ||
    (await ps
      .unregisterOnServer(pushServerUrl, nsec, "/native/unsubscribe", { token })
      .catch(() => false));
  if (removed) regStore.clear();
  if (getInspectorEmissionEnabled())
    reportAppLog({
      tag: "push.nativeUnregistered",
      summary: removed
        ? "native push unregistered"
        : "native push unregistration failed",
      links: pubLink(nsec),
      payload: { removed, hadToken: token !== null },
    });
  return removed;
};

export const mayRegisterOnItsOwn = () =>
  removals === 0 && !ps.arePushNotificationsDisabledByUser(deviceKv);
export const unregisterNativePushNotifications = async (nsec: string) => {
  removals += 1;
  try {
    const ok = await removeReg(nsec);
    if (ok) ps.setPushNotificationsDisabledByUser(deviceKv, true);
    return ok;
  } finally {
    removals -= 1;
  }
};
export const forgetNativePushRegistration = (nsec: string): Promise<void> => {
  removals += 1;
  return Promise.race([
    removeReg(nsec).then(() => {}),
    new Promise<void>((r) => setTimeout(r, 3_000)),
  ]);
};
export const syncNativeRecurringReminders = (
  nsec: string,
  times: readonly number[],
) => ps.syncRecurringReminders(pushServerUrl, nsec, times);

export const nativePushOps: PushSettingOps = {
  arePushNotificationsDisabledByUser: () =>
    ps.arePushNotificationsDisabledByUser(deviceKv),
  isEnabled: async (nsec) => {
    if (!nsec || !(await hasNotificationPermission())) return false;
    const { id, pubkey } = regStore.read();
    return id !== null && pubkey === identityFromNsec(nsec)?.pubkey;
  },
  registerPushNotifications: registerNativePushNotifications,
  requestNotificationPermission,
  setPushNotificationsDisabledByUser: (d) =>
    ps.setPushNotificationsDisabledByUser(deviceKv, d),
  unregisterPushNotifications: unregisterNativePushNotifications,
};

export const installNotificationHandler = () =>
  Notifications.setNotificationHandler({
    handleNotification: async ({ request: { content } }) => {
      const show = !(
        (!content.title && !content.body) ||
        (AppState.currentState === "active" &&
          content.data?.type === "nostr_inbox")
      );
      return {
        shouldShowBanner: show,
        shouldShowList: show,
        shouldPlaySound: show,
        shouldSetBadge: false,
      };
    },
  });
