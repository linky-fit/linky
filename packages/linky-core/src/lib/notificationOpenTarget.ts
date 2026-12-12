import type { WrapInboxEvent } from "@linky-fit/linkstr";
import { readField } from "../utils/unknown";
import { asNonEmptyString as ne } from "../utils/validation";
import { normalizePubkeyHex as pk } from "./contactIdentity";
export const NOTIFICATION_OPEN_HASH_PARAM = "notificationOpen";
const unwrap = (v: unknown): unknown => {
  if (typeof v !== "string") return v;
  const n = v.trim();
  if (!n) return null;
  if ((n[0] === "{" && n.endsWith("}")) || (n[0] === "[" && n.endsWith("]"))) {
    try {
      return JSON.parse(n);
    } catch {
      return n;
    }
  }
  return n;
};
export const readNotificationOpenRoute = (v: unknown): string | null => {
  const s = unwrap(v);
  if (typeof s === "string") return s.trim() || null;
  const notif = unwrap(readField(s, "notification"));
  const data = unwrap(readField(notif, "data") ?? readField(s, "data"));
  return (
    String(readField(s, "route") ?? readField(data, "route") ?? "").trim() ||
    null
  );
};
export const readNotificationOpenTarget = (v: unknown) => {
  const s = unwrap(v);
  if (typeof s !== "object" || s === null) return null;
  const outerEventId = String(readField(s, "outerEventId") ?? "").trim();
  const recipientPubkey = pk(ne(readField(s, "recipientPubkey")));
  if (!outerEventId || !recipientPubkey) return null;
  return {
    outerEventId,
    recipientPubkey,
    senderPubkey: pk(ne(readField(s, "senderPubkey"))),
  };
};
export const inboxPeerPubkey = (e: WrapInboxEvent): string | null =>
  e._tag === "OwnReactionConfirmed" ||
  e._tag === "OwnRetractionConfirmed" ||
  e._tag === "WrapDropped"
    ? null
    : "from" in e
      ? e.from
      : e.to;
