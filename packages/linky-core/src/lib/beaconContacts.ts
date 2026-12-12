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

export const beaconContactsFrom = (
  rows: ReadonlyArray<
    Pick<ContactRecord, "id" | "npub" | "name" | "archivedAtSec">
  >,
  blockList: ReadonlyArray<Pubkey>,
  ownPubkey: Pubkey | null,
): ReadonlyArray<BeaconContact> => {
  const hidden = new Set(ownPubkey ? [...blockList, ownPubkey] : blockList);
  return rows.flatMap((row) => {
    if (isDeletedContact(row)) return [];
    const npub = normalizeNpubIdentifier(row.npub ?? "");
    const pubkey = npub ? parsePubkey(npub) : null;
    return npub && pubkey && !hidden.has(pubkey)
      ? [{ id: row.id, pubkey, name: row.name ?? formatShortNpub(npub) }]
      : [];
  });
};

export const beaconKeyTableFor = (
  kv: KeyValueStorage,
  secretKey: NostrSecretKey,
  contacts: ReadonlyArray<BeaconContact>,
  conversations: ReadonlyArray<ConversationRecord>,
  messages: ReadonlyArray<
    Pick<MessageRecord, "conversationId" | "createdAtSec">
  >,
): ReadonlyArray<NativeBeaconKey> => {
  const contactByConv = contactIdByConversationId(conversations, contacts);
  const lastAt = new Map<string, number>();
  for (const { conversationId, createdAtSec } of messages) {
    const cid = conversationId ? contactByConv.get(conversationId) : undefined;
    if (cid && createdAtSec)
      lastAt.set(cid, Math.max(lastAt.get(cid) ?? 0, createdAtSec));
  }
  const ordered = [...contacts].sort(
    (a, b) => (lastAt.get(b.id) ?? 0) - (lastAt.get(a.id) ?? 0),
  );
  const keys = beaconKeysFor(
    kv,
    secretKey,
    ordered.map((c) => c.pubkey),
  );
  return ordered.flatMap((c, priority) => {
    const beaconKeyHex = keys.get(c.pubkey);
    return beaconKeyHex
      ? [{ pubkey: c.pubkey, beaconKeyHex, priority, name: c.name }]
      : [];
  });
};
