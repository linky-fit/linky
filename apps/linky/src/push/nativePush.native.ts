import { isFeatureEnabled } from "@linky-fit/linky-core/platform/features";
import { sleep } from "@linky-fit/linky-core/utils/time";
import { voice } from "../calls/voiceModule.native";
import { readNotificationContext } from "./notificationContextFile.native";
import { identityFromNsec, parsePubkey, voiceWake } from "@linky-fit/linkstr";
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
import * as pushServer from "./pushServer";
import type { PushRegistrationResult } from "./pushServer";
import type { PushSettingOps } from "./usePushNotificationsSetting";

/** The Android channel the push service names in every push it sends. */
export const ANDROID_CHANNEL_ID = "linky_messages";

/** The background task that shows Android's data-only pushes (pushedNotificationTask.native.ts). */
export const PUSHED_NOTIFICATION_TASK = "linky.pushed-notification";

/** Data-only pushes would show nothing without the task, so Android asks for them only once it is registered. */
const showsPushesItself = async (): Promise<boolean> =>
  Platform.OS === "android" &&
  (await TaskManager.isTaskRegisteredAsync(PUSHED_NOTIFICATION_TASK).catch(
    () => false,
  ));

const registrationStore = pushServer.makePushRegistrationStore(
  deviceKv,
  "linky.push_native_token",
  "linky.push_native_pubkey",
);

const decodeEasConfig = Schema.decodeUnknownOption(
  Schema.Struct({ projectId: NonBlankString }),
);

const pubkeyLinkOf = (currentNsec: string) => {
  const pubkey = identityFromNsec(currentNsec)?.pubkey;
  return pubkey === undefined ? {} : { pubkey };
};

/** Android shows nothing for a push naming a channel the app never created. */
export const ensureNotificationChannel = async (): Promise<void> => {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
    name: "Linky",
    importance: Notifications.AndroidImportance.HIGH,
  });
};

const isGranted = (status: Notifications.NotificationPermissionsStatus) =>
  status.granted ||
  status.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;

export const hasNotificationPermission = async (): Promise<boolean> =>
  isGranted(await Notifications.getPermissionsAsync());

/** Asks for the permission only while the system still lets the app ask. */
export const requestNotificationPermission = async (): Promise<boolean> => {
  await ensureNotificationChannel();
  const current = await Notifications.getPermissionsAsync();
  if (isGranted(current)) return true;
  if (!current.canAskAgain) return false;
  return isGranted(await Notifications.requestPermissionsAsync());
};

const PUSH_TOKEN_WAIT_MS = 12_000;

/** What Firebase reports when Google Play services are missing or never answer; offline it reports other errors. */
const NO_PLAY_SERVICES = /MISSING_INSTANCEID_SERVICE|TIMEOUT/;

/** Fails on a simulator, or on an Android phone without Google Play services; a token that arrives after the wait is dropped. */
const fetchExpoPushToken = async (): Promise<
  | { token: string }
  | Omit<Extract<PushRegistrationResult, { success: false }>, "success">
> => {
  const eas = decodeEasConfig(Constants.expoConfig?.extra?.eas);
  if (Option.isNone(eas)) return { error: "The build names no EAS project" };
  const giveUp = sleep(PUSH_TOKEN_WAIT_MS).then(() => {
    throw new Error("TIMEOUT waiting for the push token");
  });
  let devicePushToken: Notifications.DevicePushToken | undefined;
  try {
    devicePushToken = await Promise.race([
      Notifications.getDevicePushTokenAsync(),
      giveUp,
    ]);
    const { data } = await Promise.race([
      Notifications.getExpoPushTokenAsync({
        projectId: eas.value.projectId,
        devicePushToken,
      }),
      giveUp,
    ]);
    return { token: data };
  } catch (error) {
    const detail = getUnknownErrorMessage(error, "unknown");
    return {
      error: `No push token on this device: ${detail}`,
      ...(Platform.OS === "android" &&
      devicePushToken === undefined &&
      NO_PLAY_SERVICES.test(detail)
        ? { reason: "push_unavailable" }
        : {}),
    };
  }
};

let wakeDigests = new Map<string, string>();
async function callRegistration(nsec: string, dataOnly: boolean) {
  if (!isFeatureEnabled("voiceCalls")) return;
  const voipToken = await voice.token();
  if (!dataOnly && !voipToken) {
    if (Platform.OS === "ios")
      reportAppLog({
        tag: "voice.call",
        summary: "Voice call · PushKit token unavailable",
        payload: {},
      });
    return;
  }
  const context = await readNotificationContext();
  const identity = identityFromNsec(nsec);
  if (!context?.acceptCalls || identity?.pubkey !== context.recipientPubkey)
    return;
  const next = new Map<string, string>();
  let computed = 0;
  for (const key of Object.keys(context.contactNames)) {
    const peer = parsePubkey(key);
    if (
      !peer ||
      peer === identity.pubkey ||
      context.blockedPubkeys.includes(peer)
    )
      continue;
    try {
      const pair = identity.pubkey + peer;
      let digest = wakeDigests.get(pair);
      if (!digest) {
        digest = voiceWake(identity.secretKey, peer, identity.pubkey).digest;
        if (++computed % 8 === 0) await sleep(0);
      }
      next.set(pair, digest);
    } catch {
      continue;
    }
    if (next.size === 800) break;
  }
  wakeDigests = next;
  const registration = { voipToken, digests: [...next.values()] };
  if (!voipToken) return registration;
  const { applicationId, getIosPushNotificationServiceEnvironmentAsync } =
    await import("expo-application");
  if (
    applicationId !== "fit.linky.app" &&
    applicationId !== "fit.linky.expo.dev"
  )
    return registration;
  // Store builds have no embedded provisioning profile and always use production.
  const sandbox =
    (await getIosPushNotificationServiceEnvironmentAsync()) === "development";
  return { ...registration, apns: { bundle: applicationId, sandbox } };
}

const subscribe = async (
  currentNsec: string,
): Promise<PushRegistrationResult> => {
  await ensureNotificationChannel();
  if (!(await hasNotificationPermission()))
    return { success: false, error: "Notification permission not granted" };
  const fetched = await fetchExpoPushToken();
  if (!("token" in fetched)) return { success: false, ...fetched };
  const { token } = fetched;
  const dataOnly = await showsPushesItself();
  const calls = await callRegistration(currentNsec, dataOnly).catch(
    () => undefined,
  );

  const { proof } = await pushServer.proveOwnership(
    pushServerUrl,
    currentNsec,
    "subscribe",
  );
  const { pubkey } = proof;
  const response = await pushServer.postJson(
    `${pushServerUrl}/native/subscribe`,
    {
      cleanupLegacySubscriptions: true,
      installationId: pushServer.getOrCreatePushInstallationId(deviceKv),
      device: {
        platform: "expo",
        token,
        ...(dataOnly ? { dataOnly } : {}),
        calls,
      },
      recipientPubkeys: [pubkey],
      proofs: [proof],
    },
  );
  if (!response.ok)
    return {
      success: false,
      error: `HTTP ${response.status}: ${await pushServer.readErrorMessage(response)}`,
    };

  if (calls)
    reportAppLog({
      tag: "voice.call",
      summary: "Voice call · wake registration accepted",
      payload: {
        callers: calls.digests.length,
        platform: Platform.OS,
        ...("apns" in calls ? calls.apns : {}),
      },
    });
  registrationStore.write(token, pubkey);
  return { success: true };
};

const register = async (
  currentNsec: string,
): Promise<PushRegistrationResult> => {
  const result = await subscribe(currentNsec).catch(
    (error: unknown): PushRegistrationResult => ({
      success: false,
      error: getUnknownErrorMessage(error, "unknown"),
    }),
  );
  if (getInspectorEmissionEnabled())
    reportAppLog({
      tag: "push.nativeRegistered",
      summary: result.success
        ? "native push registered"
        : "native push registration failed",
      links: pubkeyLinkOf(currentNsec),
      payload: {
        platform: Platform.OS,
        ...(result.success ? {} : { error: result.error ?? "unknown" }),
      },
    });
  return result;
};

let registering: Promise<PushRegistrationResult> | null = null;

/**
 * Registers this phone's Expo push token for the identity; the push service
 * replaces the token this installation held before. A call while one runs
 * joins it.
 */
export const registerNativePushNotifications = (
  currentNsec: string,
): Promise<PushRegistrationResult> => {
  registering ??= register(currentNsec).finally(() => {
    registering = null;
  });
  return registering;
};

// A token or caller change can arrive after subscribe has already read its payload.
export async function refreshNativePush(currentNsec: string) {
  await registering;
  if (mayRegisterOnItsOwn()) await registerNativePushNotifications(currentNsec);
}

/** Asks the push service to forget the stored token, once a registration still running stored it; true when nothing stays registered. */
const removeRegistration = async (currentNsec: string): Promise<boolean> => {
  await registering;
  const { id: token } = registrationStore.read();
  const removed =
    token === null ||
    (await pushServer
      .unregisterOnServer(pushServerUrl, currentNsec, "/native/unsubscribe", {
        token,
      })
      .catch(() => false));
  if (removed) registrationStore.clear();
  if (getInspectorEmissionEnabled())
    reportAppLog({
      tag: "push.nativeUnregistered",
      summary: removed
        ? "native push unregistered"
        : "native push unregistration failed",
      links: pubkeyLinkOf(currentNsec),
      payload: { removed, hadToken: token !== null },
    });
  return removed;
};

/** Removals running, during which nothing registers on its own; a sign-out holds one until the restart. */
let removals = 0;

/** Whether PushSync may register now: the user wants notifications and no removal runs. */
export const mayRegisterOnItsOwn = (): boolean =>
  removals === 0 && !pushServer.arePushNotificationsDisabledByUser(deviceKv);

/** The user turned notifications off; they stay on while the push service still holds the token. */
export const unregisterNativePushNotifications = async (
  currentNsec: string,
): Promise<boolean> => {
  removals += 1;
  try {
    const removed = await removeRegistration(currentNsec);
    if (removed) pushServer.setPushNotificationsDisabledByUser(deviceKv, true);
    return removed;
  } finally {
    removals -= 1;
  }
};

const SIGN_OUT_UNREGISTER_WAIT_MS = 3_000;

/** A signed-out phone stops getting the identity's pushes and registers nothing until the restart; offline, the sign-out goes on without it. */
export const forgetNativePushRegistration = (
  currentNsec: string,
): Promise<void> => {
  removals += 1;
  return Promise.race([
    removeRegistration(currentNsec).then(() => undefined),
    new Promise<void>((resolve) =>
      setTimeout(resolve, SIGN_OUT_UNREGISTER_WAIT_MS),
    ),
  ]);
};

const hasNativePushRegistrationForIdentity = (
  currentNsec: string,
): Promise<boolean> => {
  const { id, pubkey } = registrationStore.read();
  return Promise.resolve(
    id !== null && pubkey === identityFromNsec(currentNsec)?.pubkey,
  );
};

export const nativePushOps: PushSettingOps & {
  readonly syncRecurringReminders: (
    currentNsec: string,
    notifyAtSecs: readonly number[],
  ) => Promise<{ success: boolean; error?: string }>;
} = {
  arePushNotificationsDisabledByUser: () =>
    pushServer.arePushNotificationsDisabledByUser(deviceKv),
  hasNativePushRegistrationForIdentity,
  registerPushNotifications: registerNativePushNotifications,
  requestNotificationPermission,
  setPushNotificationsDisabledByUser: (disabled) =>
    pushServer.setPushNotificationsDisabledByUser(deviceKv, disabled),
  syncRecurringReminders: (currentNsec, notifyAtSecs) =>
    pushServer.syncRecurringReminders(pushServerUrl, currentNsec, notifyAtSecs),
  unregisterPushNotifications: unregisterNativePushNotifications,
};

export const loadNativePush = () => Promise.resolve(nativePushOps);

const shown: Notifications.NotificationBehavior = {
  shouldShowBanner: true,
  shouldShowList: true,
  shouldPlaySound: true,
  shouldSetBadge: false,
};
const silent: Notifications.NotificationBehavior = {
  shouldShowBanner: false,
  shouldShowList: false,
  shouldPlaySound: false,
  shouldSetBadge: false,
};

/**
 * The running app shows a message itself, so its push stays silent in the
 * foreground, as the service worker keeps it. A data-only push has nothing to
 * show: the background task shows what it carries.
 */
export const notificationBehavior = (
  content: Pick<Notifications.NotificationContent, "title" | "body" | "data">,
): Notifications.NotificationBehavior =>
  (!content.title && !content.body) ||
  (AppState.currentState === "active" && content.data?.type === "nostr_inbox")
    ? silent
    : shown;

export const installNotificationHandler = (): void =>
  Notifications.setNotificationHandler({
    handleNotification: async (notification) =>
      notificationBehavior(notification.request.content),
  });
