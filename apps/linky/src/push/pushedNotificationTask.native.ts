import {
  identityFromNsec,
  Pubkey,
  RelayUrl,
  runLinkstr,
  WrapId,
  WrapInbox,
} from "@linky-fit/linkstr";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { getNewActivityCopyForLanguage } from "@linky-fit/linky-core/lib/cashuNotificationCopy";
import { NOSTR_NSEC_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { isRecord } from "@linky-fit/linky-core/utils/unknown";
import { Effect, Schema } from "effect";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { AppState, Platform } from "react-native";
import { appConfig } from "../platform/config";
import { deviceLanguage } from "../platform/deviceLanguage";
import { deviceKv } from "../platform/deviceStorage.native";
import { deviceSecretStore } from "../platform/secretStore.native";
import {
  ANDROID_CHANNEL_ID,
  PUSHED_NOTIFICATION_TASK,
} from "./nativePush.native";
import { readNotificationContext } from "./notificationContextFile.native";
import { pushedNotificationOf } from "./pushedNotification";
import { arePushNotificationsDisabledByUser } from "./pushServer";

const isInboxPush = Schema.is(
  Schema.Struct({
    type: Schema.Literal("nostr_inbox"),
    outerEventId: WrapId,
    recipientPubkey: Pubkey,
  }),
);
const isRelayUrl = Schema.is(RelayUrl);

const showPushedNotification = async (
  payload: Notifications.NotificationTaskPayload,
) => {
  if (
    "actionIdentifier" in payload ||
    AppState.currentState === "active" ||
    arePushNotificationsDisabledByUser(deviceKv)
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
  const id = nsec ? identityFromNsec(nsec) : null;
  if (id && id.pubkey !== data.recipientPubkey) return;
  const event =
    id && context?.recipientPubkey === data.recipientPubkey
      ? await runLinkstr(
          {
            secretKey: id.secretKey,
            readRelays: context.readRelays.filter(isRelayUrl),
            allowInsecureLocalhost:
              appConfig.nostrRelays.allowInsecureLocalhostRelays,
          },
          Effect.flatMap(WrapInbox, (i) =>
            i.fetchWrapEvent(data.outerEventId, { timeout: "10 seconds" }),
          ).pipe(Effect.catch(() => Effect.succeed(null))),
        )
      : null;
  const dec = event && context ? pushedNotificationOf(event, context) : null;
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
