import type { WrapInboxEvent } from "@linky-fit/linkstr";
import { asNonEmptyString } from "../utils/validation";
import { normalizePubkeyHex } from "./contactIdentity";
import { unwrapNotificationOpenValue } from "./notificationOpen";
import { readField } from "../utils/unknown";

export interface NotificationOpenTarget {
  outerEventId: string;
  recipientPubkey: string;
  senderPubkey: string | null;
}

/** The fragment parameter a notification click opens the app with: `#<route>?notificationOpen=<detail>`. */
export const NOTIFICATION_OPEN_HASH_PARAM = "notificationOpen";

export const readNotificationOpenRoute = (value: unknown): string | null => {
  const source = unwrapNotificationOpenValue(value);
  if (typeof source === "string") {
    const normalized = source.trim();
    return normalized || null;
  }

  const notification = unwrapNotificationOpenValue(
    readField(source, "notification"),
  );
  const data = unwrapNotificationOpenValue(
    readField(notification, "data") ?? readField(source, "data"),
  );
  const normalized = String(
    readField(source, "route") ?? readField(data, "route") ?? "",
  ).trim();
  return normalized || null;
};

export const readNotificationOpenTarget = (
  value: unknown,
): NotificationOpenTarget | null => {
  const source = unwrapNotificationOpenValue(value);
  if (typeof source !== "object" || source === null) return null;

  const outerEventId = String(readField(source, "outerEventId") ?? "").trim();
  const recipientPubkey = normalizePubkeyHex(
    asNonEmptyString(readField(source, "recipientPubkey")),
  );
  const senderPubkey = normalizePubkeyHex(
    asNonEmptyString(readField(source, "senderPubkey")),
  );

  if (!outerEventId || !recipientPubkey) return null;

  return { outerEventId, recipientPubkey, senderPubkey };
};

/** The other party of an inbox event, whose conversation a tapped notification opens. */
export const inboxPeerPubkey = (event: WrapInboxEvent): string | null => {
  switch (event._tag) {
    case "ChatMessageReceived":
    case "ChatMessageDeleted":
    case "ReactionAdded":
    case "ReactionRetracted":
    case "PaymentNoticeReceived":
    case "BankOfferSnapshotReceived":
    case "SeenReceiptReceived":
    case "AppMessageReceived":
      return event.from;
    case "OwnChatMessageConfirmed":
    case "OwnChatMessageDeletionConfirmed":
    case "OwnBankOfferSnapshotConfirmed":
    case "OwnSeenReceiptConfirmed":
      return event.to;
    case "OwnReactionConfirmed":
    case "OwnRetractionConfirmed":
    case "GroupMessageReceived":
    case "WrapDropped":
      return null;
  }
};
