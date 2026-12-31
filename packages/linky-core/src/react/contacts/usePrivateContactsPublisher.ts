import type { Pubkey } from "@linky-fit/linkstr";
import {
  linkstrConfigAtom,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { Effect, Exit } from "effect";
import { useEffect, useRef, useState } from "react";
import type { ListingsRecipient } from "../../lib/listingAudience";
import { platformAtom } from "../../state/platform";
import { nowSeconds } from "../../utils/time";
import { useLoadedSetting, useSettingsRepository } from "../useLinksync";

// Some relays keep addressable events for only a day.
const REFRESH_SECONDS = 12 * 60 * 60;

export const usePrivateContactsPublisher = (
  owner: Pubkey,
  recipients: readonly ListingsRecipient[],
  active: boolean,
  isCurrent: () => Promise<boolean>,
) => {
  const { kv } = useAtomValue(platformAtom);
  const relays = useAtomValue(linkstrConfigAtom)?.writeRelays;
  const settings = useSettingsRepository();
  const enabled = useLoadedSetting("publishPrivateContacts");
  const { publishPrivateContacts } = useLinkstrCommands();
  const inFlight = useRef(false);
  const [revision, retry] = useState(0);

  useEffect(() => {
    if (!active || enabled === undefined || inFlight.current) return;
    const keys =
      enabled === false ? [] : recipients.map(({ pubkey }) => pubkey);
    const storageKey = "linky.privateContacts.published." + owner;
    const previous = kv.getItem(storageKey);
    if (!keys.length && previous === null && enabled !== false) return;
    const period = keys.length ? Math.floor(nowSeconds() / REFRESH_SECONDS) : 0;
    const fingerprint = bytesToHex(
      sha256(utf8ToBytes(JSON.stringify([keys, relays, period]))),
    );
    const refresh = () => retry((value) => value + 1);
    if (previous === fingerprint) {
      if (!keys.length) return;
      const timer = setTimeout(refresh, REFRESH_SECONDS * 1000);
      return () => clearTimeout(timer);
    }

    let cancelled = false;
    const publish = async () => {
      const current = await Promise.all([
        isCurrent(),
        Effect.runPromise(settings.get("publishPrivateContacts")),
      ]).then(
        ([sameRows, setting]) => sameRows && setting === enabled,
        () => false,
      );
      if (cancelled) return;
      if (!current) {
        timer = setTimeout(refresh, 60_000);
        return;
      }
      inFlight.current = true;
      kv.trySetItem(storageKey, "pending");
      const exit = await publishPrivateContacts(keys);
      inFlight.current = false;
      if (Exit.isSuccess(exit)) kv.trySetItem(storageKey, fingerprint);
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
    enabled,
    isCurrent,
    kv,
    owner,
    publishPrivateContacts,
    recipients,
    relays,
    revision,
    settings,
  ]);
};
