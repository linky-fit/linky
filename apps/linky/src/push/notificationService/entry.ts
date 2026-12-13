// The text codec goes first: linkstr's crypto dependencies build their codecs while they load.
import "./textCodec";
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
  const notification = pushedNotificationOf(
    decodeWrapForIdentity(wrap, identity.secretKey),
    context,
  );
  return notification === null || notification === "blocked"
    ? null
    : JSON.stringify(notification);
};

Object.assign(globalThis, { linkyNotification });
