import {
  RelayUrl,
  groupSeenReceipts,
  type WrapInboxEvent,
  type ChatMessageReceipt,
  type GroupMessageReceipt,
  type Pubkey,
  type RumorId,
  type WrapDelivery,
} from "@linky-fit/linkstr";
import { Option, Schema } from "effect";
import { saltedDigest } from "../utils/saltedDigest";
import type { SeenWindow } from "./observedReadState";

const ReceiptWindow = Schema.Struct({
  pair: Schema.String,
  sinceSec: Schema.Int,
  seenUpToSec: Schema.Int,
});
const RelayResults = Schema.Struct({
  accepted: Schema.Array(RelayUrl),
  rejected: Schema.Array(RelayUrl),
  acceptedInMs: Schema.optional(Schema.Array(Schema.NullOr(Schema.Int))),
  window: Schema.optional(ReceiptWindow),
});
export const MessagePublications = Schema.Record(Schema.String, RelayResults);
export type MessagePublications = typeof MessagePublications.Type;

export type RelayResults = typeof RelayResults.Type;
const Source = Schema.Struct({
  via: RelayUrl,
  window: Schema.optional(ReceiptWindow),
});
export const MessageSources = Schema.Record(Schema.String, Source);
export type MessageSources = typeof MessageSources.Type;
const MAX_COPIES = 1500;

// The rumor identifies the message and its author. A direct message has only one peer.
export const publicationKey = (id: RumorId, peer: Pubkey | null) =>
  saltedDigest(peer ?? "", id);

const withoutQuery = (url: RelayUrl) => RelayUrl.make(url.split("?")[0]);

const relayResults = (delivery: WrapDelivery): typeof RelayResults.Type => ({
  accepted: delivery.acceptedBy.map(withoutQuery),
  acceptedInMs: delivery.acceptedInMs,
  rejected: delivery.rejectedBy.map(({ relay }) => withoutQuery(relay)),
});

export const directPublication = ({
  rumorId,
  recipientCopy,
}: Pick<
  ChatMessageReceipt,
  "rumorId" | "recipientCopy"
>): MessagePublications => ({
  [publicationKey(rumorId, null)]: relayResults(recipientCopy),
});

export function groupPublications(
  { copies, rumorId }: GroupMessageReceipt,
  me: Pubkey,
): MessagePublications {
  const results: Record<string, typeof RelayResults.Type> = {};
  for (const { recipient, delivery } of copies) {
    if (recipient !== me)
      results[publicationKey(rumorId, recipient)] = relayResults(delivery);
  }
  return results;
}

export function mergePublications<T>(
  current: Readonly<Record<string, T>>,
  incoming: Readonly<Record<string, T>>,
): Readonly<Record<string, T>> {
  const entries = Object.entries({ ...current, ...incoming });
  return Object.fromEntries(entries.slice(-MAX_COPIES));
}

const receiptWindow = (
  reader: Pubkey,
  author: Pubkey,
  { sinceSec, seenUpToSec }: SeenWindow,
) => ({ pair: saltedDigest(reader, author), sinceSec, seenUpToSec });

export function directSeenRoute<
  T extends { readonly window?: typeof ReceiptWindow.Type | undefined },
>(
  history: Readonly<Record<string, T>>,
  reader: Pubkey,
  author: Pubkey,
  at: number,
) {
  const pair = saltedDigest(reader, author);
  return Object.values(history).find(
    ({ window }) =>
      window?.pair === pair && window.sinceSec < at && at <= window.seenUpToSec,
  );
}

export const directSeenPublication = (
  reader: Pubkey,
  author: Pubkey,
  window: SeenWindow,
  {
    rumorId,
    recipientCopy,
  }: Pick<ChatMessageReceipt, "rumorId" | "recipientCopy">,
): MessagePublications => ({
  [publicationKey(rumorId, author)]: {
    ...relayResults(recipientCopy),
    window: receiptWindow(reader, author, window),
  },
});

export const groupReceiptKey = (id: RumorId, reader: Pubkey, author: Pubkey) =>
  saltedDigest("seen" + reader + author, id);

export function groupSeenPublications(
  reader: Pubkey,
  author: Pubkey,
  ids: readonly RumorId[],
  copy: WrapDelivery,
): MessagePublications {
  const result = relayResults(copy);
  return Object.fromEntries(
    ids.map((id) => [groupReceiptKey(id, reader, author), result]),
  );
}

export function messageSources(
  event: WrapInboxEvent,
  me: Pubkey,
  relay: RelayUrl,
): MessageSources {
  const via = withoutQuery(relay);
  switch (event._tag) {
    case "ChatMessageReceived":
    case "GroupMessageReceived":
      if (
        event.from === me ||
        ("action" in event && event.action && event.action.kind !== "reaction")
      )
        return {};
      return { [publicationKey(event.messageId, me)]: { via } };
    case "ReactionAdded":
      return { [publicationKey(event.reactionId, me)]: { via } };
    case "SeenReceiptReceived":
      return {
        [publicationKey(event.receiptId, me)]: {
          via,
          window: receiptWindow(event.from, me, event),
        },
      };
    case "AppMessageReceived": {
      const ids = groupSeenReceipts.decode(event);
      return Option.isSome(ids)
        ? Object.fromEntries(
            ids.value.map((id) => [
              groupReceiptKey(id, event.from, me),
              { via },
            ]),
          )
        : {};
    }
    default:
      return {};
  }
}
