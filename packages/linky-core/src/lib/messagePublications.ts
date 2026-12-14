import {
  RelayUrl,
  type ChatMessageReceipt,
  type GroupMessageReceipt,
  type Pubkey,
  type RumorId,
  type WrapDelivery,
} from "@linky-fit/linkstr";
import { Schema } from "effect";
import { saltedDigest } from "../utils/saltedDigest";

const RelayResults = Schema.Struct({
  accepted: Schema.Array(RelayUrl),
  rejected: Schema.Array(RelayUrl),
});
export const MessagePublications = Schema.Record(Schema.String, RelayResults);
export type MessagePublications = typeof MessagePublications.Type;

const MAX_COPIES = 1500;

// The rumor identifies the message and its author. A direct message has only one peer.
export const publicationKey = (id: RumorId, peer: Pubkey | null) =>
  saltedDigest(peer ?? "", id);

const withoutQuery = (url: RelayUrl) => RelayUrl.make(url.split("?")[0]);

const relayResults = (delivery: WrapDelivery): typeof RelayResults.Type => ({
  accepted: delivery.acceptedBy.map(withoutQuery),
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

export function mergePublications(
  current: MessagePublications,
  incoming: MessagePublications,
): MessagePublications {
  const entries = Object.entries({ ...current, ...incoming });
  return Object.fromEntries(entries.slice(-MAX_COPIES));
}
