import {
  parsePubkey,
  type NostrSecretKey,
  type Pubkey,
} from "@linky-fit/linkstr";
import type {
  ContactId,
  ContactRecord,
  ConversationRecord,
  MessageRecord,
} from "@linky-fit/linksync";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { isDeletedContact } from "../utils/contactName";
import { formatShortNpub } from "../utils/formatting";
import { normalizeNpubIdentifier } from "../utils/nostrNpub";
import { beaconKeysFor } from "./beaconKeys";
import type { NativeBeaconKey } from "./beaconPort";
import { contactIdByConversationId } from "./messageRows";

export interface BeaconContact {
  readonly id: ContactId;
  readonly pubkey: Pubkey;
  readonly name: string;
}

/** The contacts a beacon can be exchanged with: saved, with a valid npub, neither blocked nor the user. */
export const beaconContactsFrom = (
  rows: ReadonlyArray<
    Pick<ContactRecord, "id" | "npub" | "name" | "archivedAtSec">
  >,
  blockList: ReadonlyArray<Pubkey>,
  ownPubkey: Pubkey | null,
): ReadonlyArray<BeaconContact> => {
  const hidden = new Set(blockList);
  if (ownPubkey) hidden.add(ownPubkey);
  return rows.flatMap((row) => {
    if (isDeletedContact(row)) return [];
    const npub = normalizeNpubIdentifier(row.npub ?? "");
    const pubkey = npub ? parsePubkey(npub) : null;
    if (!npub || !pubkey || hidden.has(pubkey)) return [];
    return [{ id: row.id, pubkey, name: row.name ?? formatShortNpub(npub) }];
  });
};

const byLastMessage = (
  contacts: ReadonlyArray<BeaconContact>,
  conversations: ReadonlyArray<ConversationRecord>,
  messages: ReadonlyArray<
    Pick<MessageRecord, "conversationId" | "createdAtSec">
  >,
): ReadonlyArray<BeaconContact> => {
  const contactByConversation = contactIdByConversationId(
    conversations,
    contacts,
  );
  const lastAt = new Map<string, number>();
  for (const { conversationId, createdAtSec } of messages) {
    const contactId = conversationId
      ? contactByConversation.get(conversationId)
      : undefined;
    if (!contactId || !createdAtSec) continue;
    lastAt.set(contactId, Math.max(lastAt.get(contactId) ?? 0, createdAtSec));
  }
  return [...contacts].sort(
    (a, b) => (lastAt.get(b.id) ?? 0) - (lastAt.get(a.id) ?? 0),
  );
};

/** The table native advertises: one key per contact, the most recently messaged at priority 0. */
export const beaconKeyTableFor = (
  kv: KeyValueStorage,
  secretKey: NostrSecretKey,
  contacts: ReadonlyArray<BeaconContact>,
  conversations: ReadonlyArray<ConversationRecord>,
  messages: ReadonlyArray<
    Pick<MessageRecord, "conversationId" | "createdAtSec">
  >,
): ReadonlyArray<NativeBeaconKey> => {
  const ordered = byLastMessage(contacts, conversations, messages);
  const keys = beaconKeysFor(
    kv,
    secretKey,
    ordered.map((contact) => contact.pubkey),
  );
  return ordered.flatMap((contact, priority): NativeBeaconKey[] => {
    const beaconKeyHex = keys.get(contact.pubkey);
    return beaconKeyHex
      ? [
          {
            pubkey: contact.pubkey,
            beaconKeyHex,
            priority,
            name: contact.name,
          },
        ]
      : [];
  });
};
