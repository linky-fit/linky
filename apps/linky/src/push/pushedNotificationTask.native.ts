import {
  identityFromNsec,
  Pubkey,
  RelayUrl,
  runLinkstr,
  WrapId,
  WrapInbox,
} from "@linky-fit/linkstr";
import {
  getNewActivityCopyForLanguage,
  getRecurringReminderCopyForLanguage,
} from "@linky-fit/linky-core/lib/cashuNotificationCopy";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { NOSTR_NSEC_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { Effect, Schema } from "effect";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { AppState, Platform } from "react-native";
import { appConfig } from "../platform/config";
import { deviceLanguage } from "../platform/deviceLanguage";
import { deviceKv } from "../platform/deviceStorage.native";
import { deviceSecretStore } from "../platform/secretStore.native";
import { ANDROID_CHANNEL_ID } from "./nativePush.native";
import { readNotificationContext } from "./notificationContextFile.native";
import {
  pushedNotificationOf,
  type NotificationContext,
  type PushedNotification,
} from "./pushedNotification";
import { arePushNotificationsDisabledByUser } from "./pushServer";

const TASK_NAME = "linky.pushed-notification";
const WRAP_FETCH_TIMEOUT = "10 seconds";

const InboxPush = Schema.Struct({
  type: Schema.Literal("nostr_inbox"),
  outerEventId: WrapId,
  recipientPubkey: Pubkey,
});
const ReminderPush = Schema.Struct({
  type: Schema.Literal("recurring_reminder"),
  notifyAtSec: Schema.Number,
  recipientPubkey: Pubkey,
});
const decodePush = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Union([InboxPush, ReminderPush])),
);
const isRelayUrl = Schema.is(RelayUrl);

/** The push's own data, which Expo hands a data-only push's task as JSON. */
const pushDataOf = (payload: Notifications.NotificationTaskPayload) =>
  "actionIdentifier" in payload ? null : (payload.data.dataString ?? null);

const decryptedNotification = async (
  push: typeof InboxPush.Type,
  context: NotificationContext,
  secretKey: Parameters<typeof runLinkstr>[0]["secretKey"],
): Promise<PushedNotification | null> => {
  const event = await runLinkstr(
    {
      secretKey,
      readRelays: context.readRelays.filter(isRelayUrl),
      allowInsecureLocalhost:
        appConfig.nostrRelays.allowInsecureLocalhostRelays,
    },
    Effect.flatMap(WrapInbox, (inbox) =>
      inbox.fetchWrapEvent(push.outerEventId, { timeout: WRAP_FETCH_TIMEOUT }),
    ).pipe(Effect.catch(() => Effect.succeed(null))),
  );
  return event === null ? null : pushedNotificationOf(event, context);
};

interface InboxNotification {
  readonly content: Notifications.NotificationContentInput;
  readonly decrypted: boolean;
}

/** The notification for an inbox push: decrypted and named, or generic when the wrap cannot be read; none for another identity. */
const inboxNotification = async (
  push: typeof InboxPush.Type,
  context: NotificationContext | null,
): Promise<InboxNotification | null> => {
  const nsec = await deviceSecretStore
    .read(NOSTR_NSEC_STORAGE_KEY)
    .catch(() => null);
  const identity = nsec === null ? null : identityFromNsec(nsec);
  if (identity !== null && identity.pubkey !== push.recipientPubkey)
    return null;
  const notification =
    identity === null || context?.recipientPubkey !== push.recipientPubkey
      ? null
      : await decryptedNotification(push, context, identity.secretKey);
  if (notification === null)
    return {
      content: {
        title: "Linky",
        body: getNewActivityCopyForLanguage(
          context?.language ?? deviceLanguage(),
        ),
        data: push,
      },
      decrypted: false,
    };
  const { title, body, senderPubkey } = notification;
  return {
    content:
      senderPubkey === null
        ? { title, body, data: push }
        : {
            title,
            body,
            data: { ...push, senderPubkey },
            threadIdentifier: senderPubkey,
          },
    decrypted: true,
  };
};

const showPushedNotification = async (
  payload: Notifications.NotificationTaskPayload,
): Promise<void> => {
  const decoded = decodePush(pushDataOf(payload));
  if (decoded._tag === "None") return;
  const push = decoded.value;
  if (arePushNotificationsDisabledByUser(deviceKv)) return;
  const context = await readNotificationContext();
  if (push.type === "recurring_reminder") {
    const { title, body } = getRecurringReminderCopyForLanguage(
      context?.language ?? deviceLanguage(),
      null,
    );
    await Notifications.scheduleNotificationAsync({
      identifier: `reminder_${push.notifyAtSec}`,
      content: { title, body, data: push },
      trigger: { channelId: ANDROID_CHANNEL_ID },
    });
    return;
  }
  // The running app shows the message itself, as a foreground push stays silent.
  if (AppState.currentState === "active") return;
  const notification = await inboxNotification(push, context);
  if (notification !== null)
    await Notifications.scheduleNotificationAsync({
      identifier: push.outerEventId,
      content: notification.content,
      trigger: { channelId: ANDROID_CHANNEL_ID },
    });
  reportAppLog({
    tag: "push.backgroundShown",
    summary:
      notification === null
        ? "push for another identity dropped"
        : notification.decrypted
          ? "push shown decrypted"
          : "push shown without its message",
    links: { wrap: push.outerEventId },
    payload: {
      shown: notification !== null,
      decrypted: notification?.decrypted ?? false,
    },
  });
};

/**
 * Android delivers each push as data only (nativePush.native.ts registers so),
 * and Expo runs this task for it whether the app runs or not, so the
 * notification shows the sender's name and the decrypted message, stacked per
 * conversation. Defined while the bundle loads, as a headless start runs
 * nothing else first.
 */
export const startPushedNotificationTask = (): void => {
  if (Platform.OS !== "android") return;
  TaskManager.defineTask<Notifications.NotificationTaskPayload>(
    TASK_NAME,
    async ({ data }) => {
      await showPushedNotification(data).catch(() => undefined);
    },
  );
  void Notifications.registerTaskAsync(TASK_NAME).catch(() => undefined);
};
