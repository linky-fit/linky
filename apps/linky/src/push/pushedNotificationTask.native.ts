import { wakeCall } from "../calls/system.native";
import {
  identityFromNsec,
  Pubkey,
  RelayUrl,
  runLinkstr,
  WrapId,
  VoiceCallId,
  WrapInbox,
} from "@linky-fit/linkstr";
import { getNewActivityCopyForLanguage } from "@linky-fit/linky-core/lib/cashuNotificationCopy";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { NOSTR_NSEC_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { isRecord } from "@linky-fit/linky-core/utils/unknown";
import { Effect, Schema } from "effect";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { AppState, Platform } from "react-native";
import { appConfig } from "../platform/config";
import { deviceLanguage } from "../platform/deviceLanguage";
import { readSigner } from "../platform/nip55";
import { deviceKv } from "../platform/deviceStorage.native";
import { deviceSecretStore } from "../platform/secretStore.native";
import {
  ANDROID_CHANNEL_ID,
  PUSHED_NOTIFICATION_TASK,
} from "./nativePush.native";
import { addPushedPeer } from "./appBadge.native";
import { readNotificationContext } from "./notificationContextFile.native";
import {
  pushedNotificationOf,
  type NotificationContext,
  type PushedNotification,
} from "./pushedNotification";
import { arePushNotificationsDisabledByUser } from "./pushServer";

const WRAP_FETCH_TIMEOUT = "10 seconds";

const InboxPush = Schema.Struct({
  type: Schema.Literal("nostr_inbox"),
  outerEventId: WrapId,
  recipientPubkey: Pubkey,
});
const decodeWake = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      type: Schema.Literal("voice_call"),
      callId: VoiceCallId,
      wrapId: WrapId,
      expiresAt: Schema.Int,
    }),
  ),
);
const isInboxPush = Schema.is(InboxPush);
const isRelayUrl = Schema.is(RelayUrl);

interface ReceivedPush {
  readonly push: typeof InboxPush.Type;
  /** The push's whole data, which a tap reads back, its route included. */
  readonly data: Record<string, unknown>;
}

/** The push's own data, which Expo hands a data-only push's task as JSON; the push service sends only inbox pushes so. */
const receivedPushOf = (
  payload: Notifications.NotificationTaskPayload,
): ReceivedPush | null => {
  if ("actionIdentifier" in payload) return null;
  try {
    const data: unknown = JSON.parse(payload.data.dataString ?? "");
    return isRecord(data) && isInboxPush(data) ? { push: data, data } : null;
  } catch {
    return null;
  }
};

const decryptedNotification = async (
  push: typeof InboxPush.Type,
  context: NotificationContext,
  secretKey: import("@linky-fit/linkstr").NostrSecretKey,
): Promise<PushedNotification | "blocked" | null> => {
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
  readonly unreadPeer?: Pubkey;
}

/** The notification for an inbox push: decrypted and named, or generic when the wrap cannot be read; none for another identity or a blocked sender. */
const inboxNotification = async (
  { push, data }: ReceivedPush,
  context: NotificationContext | null,
): Promise<InboxNotification | null> => {
  const nsec = await deviceSecretStore
    .read(NOSTR_NSEC_STORAGE_KEY)
    .catch(() => null);
  const identity = nsec === null ? null : identityFromNsec(nsec);
  if (
    identity !== null &&
    (readSigner(identity.pubkey) || identity.pubkey !== push.recipientPubkey)
  )
    return null;
  const notification =
    identity === null || context?.recipientPubkey !== push.recipientPubkey
      ? null
      : await decryptedNotification(push, context, identity.secretKey);
  if (notification === "blocked") return null;
  if (notification === null)
    return {
      content: {
        title: "Linky",
        body: getNewActivityCopyForLanguage(
          context?.language ?? deviceLanguage(),
        ),
        data,
      },
      decrypted: false,
    };
  const { title, body, senderPubkey } = notification;
  return {
    content:
      senderPubkey === null
        ? { title, body, data }
        : {
            title,
            body,
            data: { ...data, senderPubkey },
            threadIdentifier: senderPubkey,
          },
    decrypted: true,
    ...(notification.unreadPeer ? { unreadPeer: notification.unreadPeer } : {}),
  };
};

const showPushedNotification = async (
  payload: Notifications.NotificationTaskPayload,
): Promise<void> => {
  const received = receivedPushOf(payload);
  // The running app shows the message itself, as a foreground push stays silent.
  if (
    received === null ||
    AppState.currentState === "active" ||
    arePushNotificationsDisabledByUser(deviceKv)
  )
    return;
  const context = await readNotificationContext().catch(() => null);
  const notification = await inboxNotification(received, context);
  const wrapId = received.push.outerEventId;
  if (notification !== null)
    await Notifications.scheduleNotificationAsync({
      identifier: wrapId,
      content: notification.content,
      trigger: { channelId: ANDROID_CHANNEL_ID },
    });
  if (notification?.unreadPeer && AppState.currentState !== "active")
    await addPushedPeer(
      received.push.recipientPubkey,
      notification.unreadPeer,
    ).catch(() => undefined);
  reportAppLog({
    tag: "push.backgroundShown",
    summary:
      notification === null
        ? "push for another identity or from a blocked sender dropped"
        : notification.decrypted
          ? "push shown decrypted"
          : "push shown without its message",
    links: { wrap: wrapId },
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
    PUSHED_NOTIFICATION_TASK,
    async ({ data }) => {
      if (!("actionIdentifier" in data)) {
        const wake = decodeWake(data.data.dataString);
        if (wake._tag === "Some") {
          await wakeCall(wake.value.callId, wake.value.wrapId).catch(
            () => undefined,
          );
          return;
        }
      }
      await showPushedNotification(data).catch(() => undefined);
    },
  );
  void Notifications.registerTaskAsync(PUSHED_NOTIFICATION_TASK).catch(
    () => undefined,
  );
};
