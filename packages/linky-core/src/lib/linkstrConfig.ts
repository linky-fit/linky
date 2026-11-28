import {
  identityFromNsec,
  InboxCursorStore,
  OutboxStore,
  type StringStorage,
} from "@linky-fit/linkstr";
import type { LinkstrConfig } from "@linky-fit/linkstr-react";
import type { InboxCursorsRepository } from "@linky-fit/linksync";
import { makeNostrRelays, type NostrRelayConfig } from "../utils/nostrRelays";
import {
  localInboxCursorKey,
  syncedInboxCursorStore,
} from "./syncedInboxCursorStore";

const OUTBOX_STORAGE_KEY = "linky.outbox";

/**
 * The linkstr runtime's config for `nsec`, with its outbox and inbox cursor
 * in `storage`; null without a valid nsec. `inboxCursors` is null before
 * sign-in, where the cursor stays on this device.
 */
export const buildLinkstrConfig = ({
  nsec,
  fetchRelays,
  inboxCursors,
  storage,
  nostrRelays,
  inspector,
}: {
  readonly nsec: string | null;
  readonly fetchRelays: ReadonlyArray<string>;
  readonly inboxCursors: InboxCursorsRepository | null;
  readonly storage: StringStorage;
  readonly nostrRelays: NostrRelayConfig;
  readonly inspector: boolean;
}): LinkstrConfig | null => {
  if (!nsec) return null;
  const identity = identityFromNsec(nsec.trim());
  if (!identity) return null;
  const relays = fetchRelays.filter(makeNostrRelays(nostrRelays).isRelayUrl);
  return {
    secretKey: identity.secretKey,
    allowInsecureLocalhost: nostrRelays.allowInsecureLocalhostRelays,
    readRelays: relays,
    writeRelays: relays,
    outboxStore: OutboxStore.fromStringStorage(storage, OUTBOX_STORAGE_KEY),
    inboxCursorStore:
      inboxCursors === null
        ? InboxCursorStore.fromStringStorage(
            storage,
            localInboxCursorKey(identity.pubkey),
          )
        : syncedInboxCursorStore({
            pubkey: identity.pubkey,
            storage,
            cursors: inboxCursors,
          }),
    inspector,
  };
};
