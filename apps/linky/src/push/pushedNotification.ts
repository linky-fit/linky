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

export const NotificationContext = Schema.Struct({
  recipientPubkey: Pubkey,
  readRelays: Schema.Array(Schema.String),
  language: Schema.String,
  operatorPubkey: Schema.NullOr(Pubkey),
  contactNames: Schema.Record(Schema.String, Schema.String),
  blockedPubkeys: Schema.Array(Schema.String),
});
export type NotificationContext = typeof NotificationContext.Type;

export interface PushedNotification {
  readonly title: string;
  readonly body: string;
  readonly senderPubkey: Pubkey | null;
}

export const contactNamesOf = (
  contacts: readonly {
    readonly archivedAtSec?: number | string | null | undefined;
    readonly name?: string | null | undefined;
    readonly nameSetByUser?: number | boolean | null | undefined;
    readonly npub?: string | null | undefined;
  }[],
): Record<string, string> => {
  const nameOf = createContactNameFormatter(contacts);
  const names: Record<string, string> = {};
  for (const c of contacts) {
    if (isDeletedContact(c)) continue;
    const pubkey = decodeNpub(normalizeNpubIdentifier(c.npub ?? "") ?? "");
    const name = nameOf(c);
    if (pubkey && name) names[pubkey] = name;
  }
  return names;
};

export const pushedNotificationOf = (
  event: WrapInboxEvent,
  context: NotificationContext,
): PushedNotification | "blocked" | null => {
  const copy = pushedWrapCopy(event, context);
  if (!copy) return null;
  if (copy.senderPubkey && context.blockedPubkeys.includes(copy.senderPubkey))
    return "blocked";
  return {
    title:
      copy.senderPubkey === null
        ? "Linky"
        : (context.contactNames[copy.senderPubkey] ??
          formatShortNpub(encodeNpub(copy.senderPubkey))),
    body: copy.body,
    senderPubkey: copy.senderPubkey,
  };
};
