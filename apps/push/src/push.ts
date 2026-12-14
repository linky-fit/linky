import { cert, getApps, initializeApp } from "firebase-admin/app";
import {
  getMessaging,
  type Message,
  type Messaging,
} from "firebase-admin/messaging";
import { createHash } from "node:crypto";
import * as webpush from "web-push";

import { isRecord } from "./guards";
import { sendWebPushRequest } from "./webPushTransport";
import { hashSecret } from "./hashSecret";
import { PushStorage } from "./storage";
import type {
  PushNotificationData,
  PushNotificationEnvelope,
  StoredNativeSubscription,
  StoredSubscription,
  WebPushSubscriptionData,
} from "./types";

interface PushDeliveryServiceOptions {
  firebaseServiceAccountJson: string | null;
  expoAccessToken: string | null;
  vapidSubject: string;
  vapidPublicKey: string;
  vapidPrivateKey: string;
  storage: PushStorage;
}

const DELIVERY_TTL_SECONDS = 24 * 60 * 60;
/** Reminders age out fast: a day-old "payment is ready" is noise. */
const REMINDER_TTL_SECONDS = 60 * 60;
const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_TIMEOUT_MS = 12_000;
const EXPO_ANDROID_CHANNEL_ID = "linky_messages";
// Expo error codes are identifiers; anything else may echo the token.
const EXPO_ERROR_CODE_PATTERN = /^[A-Za-z]{1,64}$/;
const NOTIFICATION_BODY = "Nová aktivita v Linky";
const REMINDER_BODY = "Pravidelná platba je připravena. Otevřete Linky.";

const notificationBody = (payloadData: PushNotificationData): string =>
  payloadData.type === "recurring_reminder" ? REMINDER_BODY : NOTIFICATION_BODY;

const deliveryTtlSeconds = (payloadData: PushNotificationData): number =>
  payloadData.type === "recurring_reminder"
    ? REMINDER_TTL_SECONDS
    : DELIVERY_TTL_SECONDS;

/** What identifies the event in logs; never the recipient alone. */
const describePayload = (payloadData: PushNotificationData): string =>
  payloadData.type === "recurring_reminder"
    ? `reminder=${payloadData.notifyAtSec}`
    : `outerEventId=${payloadData.outerEventId}`;

function formatShortNpub(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 18) return trimmed;
  return `${trimmed.slice(0, 10)}...${trimmed.slice(-6)}`;
}

function buildNotificationTitle(payloadData: PushNotificationData): string {
  const recipientLabel = formatShortNpub(
    payloadData.recipientNpub || payloadData.recipientPubkey,
  );
  return recipientLabel ? `Linky - ${recipientLabel}` : "Linky";
}

function isVapidKeyMismatchBody(errorBody: string | null): boolean {
  if (errorBody === null) {
    return false;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(errorBody);
  } catch {
    return false;
  }

  if (!isRecord(parsed)) {
    return false;
  }

  const message = parsed.message;
  if (message === "VAPID public key mismatch") {
    return true;
  }

  const reason = parsed.reason;
  return reason === "VapidPkHashMismatch";
}

function isPermanentPushFailure(
  statusCode: number | null,
  errorBody: string | null,
): boolean {
  if (statusCode === 404 || statusCode === 410) {
    return true;
  }

  return (
    (statusCode === 400 || statusCode === 401) &&
    isVapidKeyMismatchBody(errorBody)
  );
}

function describePermanentPushFailure(
  statusCode: number | null,
  errorBody: string | null,
): string | null {
  if (statusCode === 404) {
    return "not_found";
  }

  if (statusCode === 410) {
    return "gone";
  }

  if (
    (statusCode === 400 || statusCode === 401) &&
    isVapidKeyMismatchBody(errorBody)
  ) {
    return "vapid_key_mismatch";
  }

  return null;
}

function toWebPushSubscription(
  subscription: StoredSubscription,
): WebPushSubscriptionData {
  return {
    endpoint: subscription.endpoint,
    expirationTime: subscription.expirationTime,
    keys: {
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
    },
  };
}

function buildPushTopic(payloadData: PushNotificationData): string {
  const eventKey =
    payloadData.type === "recurring_reminder"
      ? `reminder:${payloadData.notifyAtSec}`
      : payloadData.outerEventId;
  return createHash("sha256")
    .update(`${eventKey}:${payloadData.recipientPubkey}`)
    .digest("base64url")
    .slice(0, 32);
}

function readErrorStatusCode(error: unknown): number | null {
  if (!isRecord(error)) {
    return null;
  }
  const statusCode = error.statusCode;
  return typeof statusCode === "number" && Number.isFinite(statusCode)
    ? statusCode
    : null;
}

function readErrorBody(error: unknown): string | null {
  if (!isRecord(error)) {
    return null;
  }
  const body = error.body;
  return typeof body === "string" && body.trim().length > 0 ? body : null;
}

export class PushDeliveryService {
  readonly fcmDeliveryEnabled: boolean;
  private readonly storage: PushStorage;
  private readonly messaging: Messaging | null;
  private readonly expoAccessToken: string | null;

  constructor(options: PushDeliveryServiceOptions) {
    this.storage = options.storage;
    this.expoAccessToken = options.expoAccessToken;
    webpush.setVapidDetails(
      options.vapidSubject,
      options.vapidPublicKey,
      options.vapidPrivateKey,
    );
    this.messaging = createFirebaseMessaging(
      options.firebaseServiceAccountJson,
    );
    this.fcmDeliveryEnabled = this.messaging !== null;
  }

  async deliverWeb(
    subscription: StoredSubscription,
    payloadData: PushNotificationData,
  ): Promise<void> {
    const endpointHash = hashSecret(subscription.endpoint);
    const recipientHash = hashSecret(payloadData.recipientPubkey);
    const payload: PushNotificationEnvelope = {
      title: buildNotificationTitle(payloadData),
      body: notificationBody(payloadData),
      data: payloadData,
    };

    try {
      await sendWebPushRequest(
        webpush.generateRequestDetails(
          toWebPushSubscription(subscription),
          JSON.stringify(payload),
          {
            TTL: deliveryTtlSeconds(payloadData),
            urgency: "normal",
            topic: buildPushTopic(payloadData),
          },
        ),
      );
      this.storage.countDelivery("sent");
      console.info(
        `[push] sent notification successfully id=${subscription.id} ${describePayload(payloadData)} recipient=${recipientHash} endpoint=${endpointHash} ttl=${deliveryTtlSeconds(payloadData)}`,
      );
    } catch (error) {
      this.storage.countDelivery("failed");
      const statusCode = readErrorStatusCode(error);
      const errorBody = readErrorBody(error);
      const permanentFailureReason = describePermanentPushFailure(
        statusCode,
        errorBody,
      );
      if (isPermanentPushFailure(statusCode, errorBody)) {
        this.storage.removeSubscriptionById(subscription.id);
        console.warn(
          `[push] removed subscription from db id=${subscription.id} endpoint=${endpointHash} status=${statusCode ?? "unknown"} reason=${permanentFailureReason ?? "unknown"}`,
        );
      }
      console.warn(
        `[push] delivery failed ${describePayload(payloadData)} to ${recipientHash} endpoint=${endpointHash} status=${statusCode ?? "unknown"}`,
      );
      throw error;
    }
  }

  async deliverNative(
    subscription: StoredNativeSubscription,
    payloadData: PushNotificationData,
  ): Promise<void> {
    if (subscription.platform === "expo") {
      return this.deliverExpo(subscription, payloadData);
    }
    if (this.messaging === null) {
      throw new Error("Native push delivery is not configured");
    }

    const tokenHash = hashSecret(subscription.token);
    const recipientHash = hashSecret(payloadData.recipientPubkey);
    const message: Message = {
      token: subscription.token,
      data: {
        body: notificationBody(payloadData),
        recipientNpub: payloadData.recipientNpub,
        recipientPubkey: payloadData.recipientPubkey,
        title: buildNotificationTitle(payloadData),
        type: payloadData.type,
        ...(payloadData.type === "recurring_reminder"
          ? { notifyAtSec: String(payloadData.notifyAtSec) }
          : {
              createdAt: String(payloadData.createdAt),
              outerEventId: payloadData.outerEventId,
            }),
      },
      android: {
        priority: "high",
      },
    };

    try {
      const messageId = await this.messaging.send(message, false);
      this.storage.countDelivery("sent");
      console.info(
        `[push] sent native notification successfully id=${subscription.id} ${describePayload(payloadData)} recipient=${recipientHash} token=${tokenHash} messageId=${messageId}`,
      );
    } catch (error) {
      this.storage.countDelivery("failed");
      const code = readFirebaseErrorCode(error);
      if (isPermanentFirebaseFailure(code)) {
        this.storage.removeNativeSubscriptionById(subscription.id);
        console.warn(
          `[push] removed native subscription from db id=${subscription.id} token=${tokenHash} code=${code ?? "unknown"}`,
        );
      }
      console.warn(
        `[push] native delivery failed ${describePayload(payloadData)} to ${recipientHash} token=${tokenHash} code=${code ?? "unknown"}`,
      );
      throw error;
    }
  }

  private async deliverExpo(
    subscription: StoredNativeSubscription,
    payloadData: PushNotificationData,
  ): Promise<void> {
    const tokenHash = hashSecret(subscription.token);
    const recipientHash = hashSecret(payloadData.recipientPubkey);
    const message = {
      to: subscription.token,
      priority: "high",
      ttl: deliveryTtlSeconds(payloadData),
      data: expoNotificationData(payloadData),
      // A reminder stays visible: the app's task shows inbox pushes only.
      ...(subscription.dataOnly && payloadData.type === "nostr_inbox"
        ? {}
        : {
            title: buildNotificationTitle(payloadData),
            body: notificationBody(payloadData),
            sound: "default",
            channelId: EXPO_ANDROID_CHANNEL_ID,
            // Lets the iOS app's notification service extension replace the copy with the decrypted message.
            mutableContent: true,
          }),
    };

    let ticket: ExpoPushTicket;
    try {
      ticket = await sendExpoPushMessage(message, this.expoAccessToken);
    } catch (error) {
      this.storage.countDelivery("failed");
      console.warn(
        `[push] expo delivery failed ${describePayload(payloadData)} to ${recipientHash} token=${tokenHash} reason=${error instanceof ExpoPushError ? error.reason : "request_failed"}`,
      );
      throw error;
    }

    if (ticket.status === "ok") {
      this.storage.countDelivery("sent");
      console.info(
        `[push] sent expo notification successfully id=${subscription.id} ${describePayload(payloadData)} recipient=${recipientHash} token=${tokenHash}`,
      );
      return;
    }

    this.storage.countDelivery("failed");
    if (ticket.error === "DeviceNotRegistered") {
      this.storage.removeNativeSubscriptionById(subscription.id);
      console.warn(
        `[push] removed native subscription from db id=${subscription.id} token=${tokenHash} code=DeviceNotRegistered`,
      );
    }
    console.warn(
      `[push] expo delivery failed ${describePayload(payloadData)} to ${recipientHash} token=${tokenHash} code=${ticket.error ?? "unknown"}`,
    );
    throw new ExpoPushError(`ticket_${ticket.error ?? "error"}`);
  }
}

class ExpoPushError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(`Expo push failed: ${reason}`);
    this.reason = reason;
  }
}

type ExpoPushTicket =
  | { status: "ok" }
  | { status: "error"; error: string | null };

function expoNotificationData(
  payloadData: PushNotificationData,
): Record<string, string | number> {
  const recipient = {
    recipientPubkey: payloadData.recipientPubkey,
    recipientNpub: payloadData.recipientNpub,
  };
  return payloadData.type === "recurring_reminder"
    ? {
        type: payloadData.type,
        route: "#wallet",
        ...recipient,
        notifyAtSec: payloadData.notifyAtSec,
      }
    : {
        type: payloadData.type,
        route: "#contacts",
        outerEventId: payloadData.outerEventId,
        ...recipient,
        createdAt: payloadData.createdAt,
      };
}

export async function sendExpoPushMessage(
  message: object,
  accessToken: string | null,
): Promise<ExpoPushTicket> {
  const response = await fetch(EXPO_PUSH_URL, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      ...(accessToken === null
        ? {}
        : { authorization: `Bearer ${accessToken}` }),
    },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(EXPO_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new ExpoPushError(`http_${response.status}`);
  }
  return readExpoPushTicket(await response.json());
}

function readExpoPushTicket(body: unknown): ExpoPushTicket {
  const ticket = isRecord(body) ? body.data : null;
  if (!isRecord(ticket)) {
    throw new ExpoPushError("malformed_response");
  }
  if (ticket.status === "ok") {
    return { status: "ok" };
  }
  if (ticket.status !== "error") {
    throw new ExpoPushError("malformed_response");
  }
  const details = ticket.details;
  const error = isRecord(details) ? details.error : null;
  return {
    status: "error",
    error:
      typeof error === "string" && EXPO_ERROR_CODE_PATTERN.test(error)
        ? error
        : null,
  };
}

function createFirebaseMessaging(
  firebaseServiceAccountJson: string | null,
): Messaging | null {
  if (firebaseServiceAccountJson === null) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(firebaseServiceAccountJson);
  } catch (error) {
    console.error("[push] invalid PUSH_FIREBASE_SERVICE_ACCOUNT_JSON", error);
    return null;
  }

  if (!isRecord(parsed)) {
    console.error(
      "[push] PUSH_FIREBASE_SERVICE_ACCOUNT_JSON must parse to an object",
    );
    return null;
  }

  const projectId = parsed.project_id;
  const clientEmail = parsed.client_email;
  const privateKey = parsed.private_key;
  if (
    typeof projectId !== "string" ||
    typeof clientEmail !== "string" ||
    typeof privateKey !== "string"
  ) {
    console.error(
      "[push] PUSH_FIREBASE_SERVICE_ACCOUNT_JSON is missing project_id, client_email or private_key",
    );
    return null;
  }

  const app =
    getApps()[0] ??
    initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey,
      }),
      projectId,
    });
  return getMessaging(app);
}

function readFirebaseErrorCode(error: unknown): string | null {
  if (!isRecord(error)) {
    return null;
  }
  const code = error.code;
  return typeof code === "string" && code.trim().length > 0 ? code : null;
}

function isPermanentFirebaseFailure(code: string | null): boolean {
  return (
    code === "messaging/invalid-registration-token" ||
    code === "messaging/registration-token-not-registered"
  );
}
