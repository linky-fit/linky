import {
  decodeNpub,
  encodeNpub,
  Pubkey,
  type WrapInboxEvent,
} from "@linky-fit/linkstr";
import { pushedWrapCopy } from "@linky-fit/linky-core/lib/pushedWrapCopy";
import {
  createContactNameFormatter,
  isDeletedContact,
} from "@linky-fit/linky-core/utils/contactName";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { Schema } from "effect";

/**
 * What the app leaves on the device for the code that shows a push while the
 * app does not run: the iOS notification service extension and the Android
 * background task. Signing out clears it.
 */
export const NotificationContext = Schema.Struct({
  recipientPubkey: Pubkey,
  readRelays: Schema.Array(Schema.String),
  dmRelays: Schema.optional(Schema.Array(Schema.String)),
  language: Schema.String,
  acceptCalls: Schema.optional(Schema.Boolean),
  proxyPayments: Schema.optional(Schema.Boolean),
  operatorPubkey: Schema.NullOr(Pubkey),
  /** Display names by contact pubkey, as the contact list shows them. */
  contactNames: Schema.Record(Schema.String, Schema.String),
  /** Peers whose messages the inbox drops, so no notification names them or shows their text. */
  blockedPubkeys: Schema.Array(Schema.String),
});
export type NotificationContext = typeof NotificationContext.Type;

interface NamedContact {
  readonly archivedAtSec?: number | string | null | undefined;
  readonly name?: string | null | undefined;
  readonly nameSetByUser?: number | boolean | null | undefined;
  readonly npub?: string | null | undefined;
}

export const contactNamesOf = (
  contacts: readonly NamedContact[],
): Record<string, string> => {
  const nameOf = createContactNameFormatter(contacts);
  const names: Record<string, string> = {};
  for (const contact of contacts) {
    if (isDeletedContact(contact)) continue;
    const pubkey = decodeNpub(
      normalizeNpubIdentifier(contact.npub ?? "") ?? "",
    );
    if (pubkey !== null)
      names[pubkey] =
        nameOf(contact) || names[pubkey] || formatShortNpub(encodeNpub(pubkey));
  }
  return names;
};

export interface PushedNotification {
  readonly title: string;
  readonly body: string;
  /** The conversation the notification belongs to; null for one about no peer. */
  readonly senderPubkey: Pubkey | null;
  readonly unreadPeer: Pubkey | null;
}

const senderTitle = (
  senderPubkey: Pubkey | null,
  contactNames: NotificationContext["contactNames"],
): string => {
  if (senderPubkey === null) return "Linky";
  return (
    contactNames[senderPubkey] ?? formatShortNpub(encodeNpub(senderPubkey))
  );
};

/** A decrypted pushed wrap as a chat app shows it: the sender's name over the message; "blocked" for a blocked sender's. */
export const pushedNotificationOf = (
  event: WrapInboxEvent,
  context: NotificationContext,
): PushedNotification | "blocked" | null => {
  const copy = pushedWrapCopy(event, context);
  if (copy === null) return null;
  if (
    copy.senderPubkey !== null &&
    context.blockedPubkeys.includes(copy.senderPubkey)
  )
    return "blocked";
  return {
    title: senderTitle(copy.senderPubkey, context.contactNames),
    body: copy.body,
    senderPubkey: copy.senderPubkey,
    unreadPeer: copy.isPaymentNotice ? null : copy.senderPubkey,
  };
};
