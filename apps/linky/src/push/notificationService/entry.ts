// The text codec goes first: linkstr's crypto dependencies build their codecs while they load.
import "./textCodec";
import { proxyPaymentNotice } from "@linky-fit/linky-core/lib/proxyPaymentNotice";
import { getDefaultLang } from "@linky-fit/linky-core/utils/browserPreferences";
import {
  decodeWrapForIdentity,
  identityFromNsec,
  Pubkey,
} from "@linky-fit/linkstr";
import { Schema } from "effect";
import {
  NotificationContext,
  pushedNotificationOf,
} from "../pushedNotification";

const Input = Schema.fromJsonString(
  Schema.Struct({
    nsec: Schema.String,
    recipientPubkey: Pubkey,
    wrap: Schema.Unknown,
    context: NotificationContext,
  }),
);
const decodeInput = Schema.decodeUnknownOption(Input);

/**
 * The iOS notification service extension's entry: a JSON `{ nsec,
 * recipientPubkey, wrap, context }` in, the notification's JSON `{ title, body,
 * senderPubkey, unreadPeer }` out, or null when the push is for another identity, the
 * wrap has nothing to show or its sender is blocked.
 */
const linkyNotification = (input: string): string | null => {
  const decoded = decodeInput(input);
  if (decoded._tag === "None") return null;
  const { nsec, recipientPubkey, wrap, context } = decoded.value;
  const identity = identityFromNsec(nsec);
  if (
    identity === null ||
    identity.pubkey !== recipientPubkey ||
    context.recipientPubkey !== recipientPubkey
  )
    return null;
  const event = decodeWrapForIdentity(wrap, identity.secretKey);
  const notification = pushedNotificationOf(event, context);
  if (notification === null || notification === "blocked") return null;
  if (event._tag === "BankOfferSnapshotReceived" && !context.proxyPayments) {
    const notice = proxyPaymentNotice[getDefaultLang(context.language)];
    const body = event.status === "offered" ? notice.request : notice.update;
    return JSON.stringify({ ...notification, body });
  }
  return JSON.stringify(notification);
};

Object.assign(globalThis, { linkyNotification });
