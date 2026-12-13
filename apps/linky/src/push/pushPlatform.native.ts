import * as Lstr from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  getInspectorEmissionEnabled,
  reportAppLog,
} from "@linky-fit/linky-core/inspector";
import { getNewActivityCopyForLanguage } from "@linky-fit/linky-core/lib/wallet";
import { platformAtom } from "@linky-fit/linky-core/state/session";
import {
  getUnknownErrorMessage,
  isRecord,
  NonBlankString,
  NOSTR_NSEC_STORAGE_KEY,
} from "@linky-fit/linky-core/utils";
import { Effect, Option, Schema } from "effect";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import * as Updates from "expo-updates";
import { useState } from "react";
import { AppState, Platform } from "react-native";
import { appConfig, pushServerUrl } from "../platform/config";
import {
  deviceLanguage,
  takeUpdateOnNextRestart,
} from "../platform/device.native";
import { deviceKv } from "../platform/nativeLowLevel.native";
import { deviceSecretStore } from "../platform/storage.native";
import { readNotificationContext } from "./notificationContextFile.native";
import * as ps from "./pushShared";
export { forgetNativePushRegistration as forgetPushRegistration };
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
  const pubkey = Lstr.identityFromNsec(nsec)?.pubkey;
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
const subscribe = async (nsec: string): Promise<ps.PushRegistrationResult> => {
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
let registering: Promise<ps.PushRegistrationResult> | null = null;
let removals = 0;
export const registerNativePushNotifications = (
  nsec: string,
): Promise<ps.PushRegistrationResult> =>
  (registering ??= subscribe(nsec)
    .catch(
      (e: unknown): ps.PushRegistrationResult => ({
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
export const nativePushOps: ps.PushSettingOps = {
  arePushNotificationsDisabledByUser: () =>
    ps.arePushNotificationsDisabledByUser(deviceKv),
  isEnabled: async (nsec) => {
    if (!nsec || !(await hasNotificationPermission())) return false;
    const { id, pubkey } = regStore.read();
    return id !== null && pubkey === Lstr.identityFromNsec(nsec)?.pubkey;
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
/** Notifies at once of what the running app received while in the background, unless the user turned notifications off; the tag replaces an earlier notification with the same tag. */
const showLocalNotification = async (
  title: string,
  body: string,
  tag?: string,
): Promise<void> => {
  if (
    AppState.currentState === "active" ||
    ps.arePushNotificationsDisabledByUser(deviceKv)
  )
    return;
  if (!(await hasNotificationPermission())) return;
  await Notifications.scheduleNotificationAsync({
    ...(tag === undefined ? {} : { identifier: tag }),
    content: { title, body },
    trigger: { channelId: ANDROID_CHANNEL_ID },
  });
};
export const useLocalNotification = () => showLocalNotification;
export const useNotificationsSwitch = (): ps.PushNotificationsSetting | null =>
  ps.usePushNotificationsSetting(nativePushOps);
export const isNotificationsSwitchHidden = (): boolean => false;
const isInboxPush = Schema.is(
  Schema.Struct({
    type: Schema.Literal("nostr_inbox"),
    outerEventId: Lstr.WrapId,
    recipientPubkey: Lstr.Pubkey,
  }),
);
const isRelayUrl = Schema.is(Lstr.RelayUrl);
const showPushedNotification = async (
  payload: Notifications.NotificationTaskPayload,
) => {
  if (
    "actionIdentifier" in payload ||
    AppState.currentState === "active" ||
    ps.arePushNotificationsDisabledByUser(deviceKv)
  )
    return;
  let data: unknown;
  try {
    data = JSON.parse(payload.data.dataString ?? "");
  } catch {
    return;
  }
  if (!isRecord(data) || !isInboxPush(data)) return;
  const context = await readNotificationContext().catch(() => null);
  const nsec = await deviceSecretStore
    .read(NOSTR_NSEC_STORAGE_KEY)
    .catch(() => null);
  const id = nsec ? Lstr.identityFromNsec(nsec) : null;
  if (id && id.pubkey !== data.recipientPubkey) return;
  const event =
    id && context?.recipientPubkey === data.recipientPubkey
      ? await Lstr.runLinkstr(
          {
            secretKey: id.secretKey,
            readRelays: context.readRelays.filter(isRelayUrl),
            allowInsecureLocalhost:
              appConfig.nostrRelays.allowInsecureLocalhostRelays,
          },
          Effect.flatMap(Lstr.WrapInbox, (i) =>
            i.fetchWrapEvent(data.outerEventId, { timeout: "10 seconds" }),
          ).pipe(Effect.catch(() => Effect.succeed(null))),
        )
      : null;
  const dec = event && context ? ps.pushedNotificationOf(event, context) : null;
  if (dec === "blocked")
    return reportAppLog({
      tag: "push.backgroundShown",
      summary: "push dropped",
      links: { wrap: data.outerEventId },
      payload: { shown: false, decrypted: false },
    });
  const content: Notifications.NotificationContentInput = dec
    ? dec.senderPubkey === null
      ? { title: dec.title, body: dec.body, data }
      : {
          title: dec.title,
          body: dec.body,
          data: { ...data, senderPubkey: dec.senderPubkey },
          threadIdentifier: dec.senderPubkey,
        }
    : {
        title: "Linky",
        body: getNewActivityCopyForLanguage(
          context?.language ?? deviceLanguage(),
        ),
        data,
      };
  await Notifications.scheduleNotificationAsync({
    identifier: data.outerEventId,
    content,
    trigger: { channelId: ANDROID_CHANNEL_ID },
  });
  reportAppLog({
    tag: "push.backgroundShown",
    summary: dec ? "push shown decrypted" : "push shown generic",
    links: { wrap: data.outerEventId },
    payload: { shown: true, decrypted: dec !== null },
  });
};
export const startPushedNotificationTask = (): void => {
  if (Platform.OS !== "android") return;
  TaskManager.defineTask<Notifications.NotificationTaskPayload>(
    PUSHED_NOTIFICATION_TASK,
    async ({ data }) =>
      void (await showPushedNotification(data).catch(() => {})),
  );
  void Notifications.registerTaskAsync(PUSHED_NOTIFICATION_TASK).catch(
    () => {},
  );
};
/** Reloads into the downloaded update once running wallet work settles; `applying` stays true until the reload. */
export function useTakeOtaUpdate(updateId: string | undefined) {
  const { lifecycle } = useAtomValue(platformAtom);
  const [applying, setApplying] = useState(false);
  const take = () => {
    setApplying(true);
    reportAppLog({
      tag: "otaUpdate.reloadRequested",
      summary: "Reloading into the downloaded update once no wallet work runs",
      links: updateId ? { otaUpdate: updateId } : {},
      payload: { channel: Updates.channel },
    });
    // Running work may still take leases a pending reload refuses, so the reload waits until it settles.
    void (lifecycle.walletWorkSettled?.() ?? Promise.resolve()).then(() => {
      takeUpdateOnNextRestart();
      lifecycle.reload();
    });
  };
  return { applying, take };
}
