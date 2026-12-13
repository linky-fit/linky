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

const decodeInput = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      nsec: Schema.String,
      recipientPubkey: Pubkey,
      wrap: Schema.Unknown,
      context: NotificationContext,
    }),
  ),
);

const linkyNotification = (input: string): string | null => {
  const dec = decodeInput(input);
  if (dec._tag === "None") return null;
  const { nsec, recipientPubkey, wrap, context } = dec.value;
  const id = identityFromNsec(nsec);
  if (
    !id ||
    id.pubkey !== recipientPubkey ||
    context.recipientPubkey !== recipientPubkey
  )
    return null;
  const n = pushedNotificationOf(
    decodeWrapForIdentity(wrap, id.secretKey),
    context,
  );
  return n && n !== "blocked" ? JSON.stringify(n) : null;
};

Object.assign(globalThis, { linkyNotification });
