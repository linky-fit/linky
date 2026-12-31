import {
  identityFromNsec,
  InboxCursorStore,
  OutboxStore,
  type Pubkey,
  type StringStorage,
  WatchCoverageStore,
  type ExternalSigner,
} from "@linky-fit/linkstr";
import { onchainTransferChannel } from "@linky-fit/onchain-transfer";
import type { OnchainOperator } from "./onchainOperator";
import type { LinkstrConfig } from "@linky-fit/linkstr-react";
import type { InboxCursorsRepository } from "@linky-fit/linksync";
import type { KeyValuePort } from "../platform/ports";
import {
  relayIdentity,
  makeNostrRelays,
  type NostrRelayConfig,
} from "../utils/nostrRelays";
import { kvHandledWrapStore } from "./handledWrapStore";
import {
  localInboxCursorKey,
  syncedInboxCursorStore,
} from "./syncedInboxCursorStore";

export const OUTBOX_STORAGE_KEY = "linky.outbox";

/** The per-identity prefix; the event kind follows. */
const watchCoverageKeyPrefix = (pubkey: Pubkey): string =>
  `linky.watch_coverage.${pubkey}.`;

interface RelayPreferences {
  readonly dmRelays: readonly string[] | undefined;
  readonly markers: Readonly<Record<string, "read" | "write">> | undefined;
}

export const linkstrRelayPolicy = (
  nostrRelays: NostrRelayConfig,
  fetchRelays: readonly string[],
  preferences?: RelayPreferences,
) => {
  const relays = fetchRelays.filter(makeNostrRelays(nostrRelays).isRelayUrl);
  const directed = (exclude: "read" | "write") => {
    const filtered = relays.filter(
      (url) => preferences?.markers?.[relayIdentity(url)] !== exclude,
    );
    return filtered.length ? filtered : relays;
  };
  const inbox = preferences?.dmRelays?.filter(
    makeNostrRelays(nostrRelays).isRelayUrl,
  );
  return {
    allowInsecureLocalhost: nostrRelays.allowInsecureLocalhostRelays,
    readRelays: directed("write"),
    writeRelays: directed("read"),
    dmRelays: inbox?.length ? inbox : relays,
  };
};

/**
 * The linkstr runtime's config for the active identity, with its outbox, inbox cursor and
 * watch coverage in `storage`; null without credentials. `inboxCursors` is null before
 * sign-in, where the cursor stays on this device. With `handledWraps`, the
 * inbox skips the wraps this device handled for good, recorded there.
 */
export const buildLinkstrConfig = ({
  nsec,
  signer,
  onchainOperator,
  fetchRelays,
  preferences,
  inboxCursors,
  storage,
  nostrRelays,
  inspector,
  handledWraps,
}: {
  readonly onchainOperator?: OnchainOperator | null;
  readonly signer?: ExternalSigner | null;
  readonly nsec: string | null;
  readonly preferences?: RelayPreferences;
  readonly fetchRelays: ReadonlyArray<string>;
  readonly inboxCursors: InboxCursorsRepository | null;
  readonly storage: StringStorage;
  readonly nostrRelays: NostrRelayConfig;
  readonly inspector: boolean;
  readonly handledWraps?: KeyValuePort;
}): LinkstrConfig | null => {
  const identity = signer ?? (nsec ? identityFromNsec(nsec.trim()) : null);
  if (!identity) return null;
  return {
    ...("secretKey" in identity
      ? { secretKey: identity.secretKey }
      : { signer: identity }),
    ...linkstrRelayPolicy(nostrRelays, fetchRelays, preferences),
    appMessageFallback: onchainOperator
      ? { app: onchainTransferChannel.app, peer: onchainOperator.pubkey }
      : undefined,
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
    watchCoverageStore: WatchCoverageStore.fromStringStorage(
      storage,
      watchCoverageKeyPrefix(identity.pubkey),
    ),
    inspector,
    ...(handledWraps === undefined
      ? {}
      : {
          handledWrapStore: kvHandledWrapStore(handledWraps, identity.pubkey),
        }),
  };
};
