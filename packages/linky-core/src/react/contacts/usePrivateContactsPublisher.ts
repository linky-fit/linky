import { parsePubkey, type Pubkey } from "@linky-fit/linkstr";
import {
  linkstrConfigAtom,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { Exit } from "effect";
import { useEffect, useRef, useState } from "react";
import type { ListingsRecipient } from "../../lib/listingAudience";
import { platformAtom } from "../../state/platform";
import { nowSeconds } from "../../utils/time";
import type { ContactRecord } from "@linky-fit/linksync";
import { blockListAtom } from "../../state/contacts/blockList";
import { isDeletedContact } from "../../utils/contactName";

// Some relays keep addressable events for only a day.
const REFRESH_SECONDS = 12 * 60 * 60;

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
  const previousKeys = useRef<readonly Pubkey[]>([]);
  const { publishPrivateContacts } = useLinkstrCommands();
  const inFlight = useRef(false);
  const [revision, retry] = useState(0);

  useEffect(() => {
    if (!active || inFlight.current) return;
    const keys = recipients.map(({ pubkey }) => pubkey);
    const removed = new Set([...blocked, ...previousKeys.current]);
    for (const row of rows) {
      if (!isDeletedContact(row) || !row.npub) continue;
      const key = parsePubkey(row.npub);
      if (key) removed.add(key);
    }
    for (const key of keys) removed.delete(key);
    const storageKey = "linky.privateContacts.published." + owner;
    const previous = kv.getItem(storageKey);
    if (!keys.length && previous === null && !removed.size) return;
    const period = keys.length ? Math.floor(nowSeconds() / REFRESH_SECONDS) : 0;
    const fingerprint = bytesToHex(
      sha256(utf8ToBytes(JSON.stringify([keys, relays, period]))),
    );
    const refresh = () => retry((value) => value + 1);
    if (previous === fingerprint) {
      previousKeys.current = keys;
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
      inFlight.current = true;
      kv.trySetItem(storageKey, "pending");
      previousKeys.current = [...removed, ...keys];
      const exit = await publishPrivateContacts(keys, [...removed]);
      inFlight.current = false;
      if (Exit.isSuccess(exit)) {
        previousKeys.current = keys;
        kv.trySetItem(storageKey, fingerprint);
      }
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
