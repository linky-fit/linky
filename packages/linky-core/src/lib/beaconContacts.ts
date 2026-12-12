import * as LSTR from "@linky-fit/linkstr";
import type * as LS from "@linky-fit/linksync";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { isDeletedContact } from "../utils/contactName";
import { formatShortNpub } from "../utils/formatting";
import { normalizeNpubIdentifier } from "../utils/nostrNpub";
import { beaconKeysFor } from "./beaconKeys";
import type { NativeBeaconKey } from "./beaconPort";
import { contactIdByConversationId } from "./messageRows";
export interface BeaconContact {
  readonly id: LS.ContactId;
  readonly pubkey: LSTR.Pubkey;
  readonly name: string;
}
export const beaconContactsFrom = (
  rows: ReadonlyArray<
    Pick<LS.ContactRecord, "id" | "npub" | "name" | "archivedAtSec">
  >,
  blocked: ReadonlyArray<LSTR.Pubkey>,
  own: LSTR.Pubkey | null,
): ReadonlyArray<BeaconContact> => {
  const hide = new Set(own ? [...blocked, own] : blocked);
  return rows.flatMap((r) => {
    if (isDeletedContact(r)) return [];
    const npub = normalizeNpubIdentifier(r.npub ?? "");
    const pubkey = npub ? LSTR.parsePubkey(npub) : null;
    return npub && pubkey && !hide.has(pubkey)
      ? [{ id: r.id, pubkey, name: r.name ?? formatShortNpub(npub) }]
      : [];
  });
};
export const beaconKeyTableFor = (
  kv: KeyValueStorage,
  sk: LSTR.NostrSecretKey,
  contacts: ReadonlyArray<BeaconContact>,
  convs: ReadonlyArray<LS.ConversationRecord>,
  msgs: ReadonlyArray<
    Pick<LS.MessageRecord, "conversationId" | "createdAtSec">
  >,
): ReadonlyArray<NativeBeaconKey> => {
  const byC = contactIdByConversationId(convs, contacts);
  const last = new Map<string, number>();
  for (const m of msgs) {
    const cid = m.conversationId ? byC.get(m.conversationId) : undefined;
    if (cid && m.createdAtSec)
      last.set(cid, Math.max(last.get(cid) ?? 0, m.createdAtSec));
  }
  const ord = [...contacts].sort(
    (a, b) => (last.get(b.id) ?? 0) - (last.get(a.id) ?? 0),
  );
  const keys = beaconKeysFor(
    kv,
    sk,
    ord.map((c) => c.pubkey),
  );
  return ord.flatMap((c, priority) => {
    const beaconKeyHex = keys.get(c.pubkey);
    return beaconKeyHex
      ? [{ pubkey: c.pubkey, beaconKeyHex, priority, name: c.name }]
      : [];
  });
};
