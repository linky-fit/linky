import { parsePubkey, type Pubkey } from "@linky-fit/linkstr";
import {
  linkstrConfigAtom,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { Exit, Schema } from "effect";
import { useEffect, useRef, useState } from "react";
import type { ListingsRecipient } from "../../lib/listingAudience";
import { platformAtom } from "../../state/platform";
import { readKvJson } from "../../utils/storage";
import { nowSeconds } from "../../utils/time";
import type { ContactRecord } from "@linky-fit/linksync";
import { blockListAtom } from "../../state/contacts/blockList";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { isDeletedContact } from "../../utils/contactName";

// Some relays keep addressable events for only a day.
const REFRESH_SECONDS = 12 * 60 * 60;
const Published = Schema.NullOr(
  Schema.Struct({
    fingerprint: Schema.String,
    members: Schema.Array(Schema.String),
  }),
);
const hash = (value: string) => bytesToHex(sha256(utf8ToBytes(value)));

export const usePrivateContactsPublisher = (
  owner: Pubkey,
  rows: readonly ContactRecord[],
  recipients: readonly ListingsRecipient[],
  active: boolean,
  isCurrent: () => Promise<boolean>,
) => {
  const { kv } = useAtomValue(platformAtom);
  const relays = useAtomValue(linkstrConfigAtom)?.writeRelays;
  const blocked = useAtomValue(blockListAtom);
  const { publishPrivateContacts } = useLinkstrCommands();
  const inFlight = useRef(false);
  const [revision, retry] = useState(0);

  useEffect(() => {
    if (!active || inFlight.current) return;
    const keys = recipients.map(({ pubkey }) => pubkey);
    const removed = new Set(blocked);
    for (const row of rows) {
      if (!isDeletedContact(row) || !row.npub) continue;
      const key = parsePubkey(normalizeNpubIdentifier(row.npub) ?? row.npub);
      if (key) removed.add(key);
    }
    for (const key of keys) removed.delete(key);
    const storageKey = "linky.privateContacts.published." + owner;
    const previous = readKvJson(kv, storageKey, Published, null);
    if (!keys.length && previous === null && !removed.size) return;
    const period = keys.length ? Math.floor(nowSeconds() / REFRESH_SECONDS) : 0;
    const fingerprint = hash(
      JSON.stringify([keys, [...removed].sort(), relays, period]),
    );
    const refresh = () => retry((value) => value + 1);
    if (previous?.fingerprint === fingerprint) {
      if (!keys.length) return;
      const timer = setTimeout(refresh, REFRESH_SECONDS * 1000);
      return () => clearTimeout(timer);
    }

    let cancelled = false;
    const publish = async () => {
      const current = await isCurrent().catch(() => false);
      if (cancelled) return;
      if (!current) {
        timer = setTimeout(refresh, 60_000);
        return;
      }
      // A key edited just before closing has no archive row. Remember it until the replacement succeeds.
      const memberId = (p: Pubkey) => hash(owner + p);
      const members = keys.map(memberId);
      const previousMembers = new Set(previous?.members);
      const pending = {
        fingerprint: "pending",
        members: [...new Set([...previousMembers, ...members])],
      };
      if (!kv.trySetItem(storageKey, JSON.stringify(pending))) {
        timer = setTimeout(refresh, 60_000);
        return;
      }
      inFlight.current = true;
      const exit = await publishPrivateContacts(
        keys,
        (p) => removed.has(p) || previousMembers.has(memberId(p)),
      );
      inFlight.current = false;
      if (Exit.isSuccess(exit))
        kv.trySetItem(storageKey, JSON.stringify({ fingerprint, members }));
      if (cancelled) refresh();
      else if (Exit.isFailure(exit)) timer = setTimeout(refresh, 60_000);
      else if (keys.length) timer = setTimeout(refresh, REFRESH_SECONDS * 1000);
    };
    let timer = setTimeout(() => void publish(), 1500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    active,
    blocked,
    isCurrent,
    kv,
    owner,
    publishPrivateContacts,
    recipients,
    relays,
    revision,
    rows,
  ]);
};
