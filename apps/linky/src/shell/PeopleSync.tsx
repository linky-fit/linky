import { useCallAdvertisement } from "../calls/preferences";
import { useCalling } from "../calls/system";
import { diagnosticsEnabled } from "@linky-fit/linky-core/diagnostics/diagnosticsLog";
import {
  linkstrConfigAtom,
  useAtomSet,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import { buildLinkstrConfig } from "@linky-fit/linky-core/lib/linkstrConfig";
import { useContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useProfileCache } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useOwnLightningAddressClaimDriver } from "@linky-fit/linky-core/react/profile/ownAddressClaim";
import { useOwnProfileFromWatch } from "@linky-fit/linky-core/react/profile/useOwnProfileFromWatch";
import { useLinkstrProfileSync } from "@linky-fit/linky-core/react/useLinkstrProfileSync";
import {
  useAccountHydrated,
  useContactsRepository,
  useInboxCursorsRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { useMuteListSync } from "@linky-fit/linky-core/react/useMuteListSync";
import { useSyncedNostrIdentityToAdopt } from "@linky-fit/linky-core/react/useSyncedNostrIdentity";
import {
  nostrRelayUrlsAtom,
  relayPreferencesAtom,
} from "@linky-fit/linky-core/state/messages/relays";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { evoluAtom } from "@linky-fit/linky-core/state/session/evolu";
import {
  currentNpubAtom,
  currentNsecAtom,
  currentPubkeyAtom,
} from "@linky-fit/linky-core/state/session/session";
import { Suspense, useEffect, useMemo } from "react";
import { MessagesSync } from "../chat/MessagesSync";
import { ListingsSync } from "../collaboration/ListingsSync";
import { linkstrStorage } from "../platform/linkstrStorage";
import { RelaySync } from "../settings/RelaySync";
import {
  LinkstrInspectorBridge,
  useInspectorPrefs,
} from "../inspector/useInspector";
import { useCurrentRoute } from "../navigation/navigate";
import { handledWrapStorage } from "./handledWrapStorage";
import { useNetworkReady } from "./useNetworkReady";

/** Watches Nostr profiles and updates the profile cache without re-rendering sibling messaging/listings syncs. */
function ProfileSync({ enabled }: { readonly enabled: boolean }) {
  useCallAdvertisement(enabled);
  const { kv } = useAtomValue(platformAtom);
  const npub = useAtomValue(currentNpubAtom);
  const { cache, setMetadataByNpub, setPictureByNpub, setStatusByNpub } =
    useProfileCache();
  useLinkstrProfileSync({
    avatarCache: null,
    kv,
    contacts: useContacts(),
    contactsRepository: useContactsRepository(),
    currentNpub: npub,
    enabled,
    routeKind: useCurrentRoute()?.kind ?? "",
    setNostrMetadataByNpub: setMetadataByNpub,
    setNostrPictureByNpub: setPictureByNpub,
    setNostrStatusByNpub: setStatusByNpub,
  });
  useOwnProfileFromWatch({
    currentNpub: npub,
    metadataByNpub: cache.metadataByNpub,
    pictureByNpub: cache.pictureByNpub,
    statusByNpub: cache.statusByNpub,
  });
  return null;
}

/**
 * The signed-in identity's Nostr runtime with the people watchers: the
 * profiles of every contact and the own one, the mute list, the messaging
 * engine and the listings documents. They run once the account is hydrated and its identity settled,
 * while the device is online and the app in the foreground or in a native call.
 */
export function PeopleSync() {
  const { kv, config } = useAtomValue(platformAtom);
  const nsec = useAtomValue(currentNsecAtom);
  const pubkey = useAtomValue(currentPubkeyAtom);
  const relayUrls = useAtomValue(nostrRelayUrlsAtom);
  const preferences = useAtomValue(relayPreferencesAtom);
  const inboxCursors = useInboxCursorsRepository();
  const setLinkstrConfig = useAtomSet(linkstrConfigAtom);
  const inspecting = useInspectorPrefs().emitting || diagnosticsEnabled();
  const hydrated = useAccountHydrated();
  const identityToAdopt = useSyncedNostrIdentityToAdopt(nsec ?? "");
  const network = useNetworkReady(useCalling());
  const enabled =
    Boolean(nsec) && hydrated && identityToAdopt === null && network.ready;

  const memoryOnly = useAtomValue(evoluAtom)?.memoryOnly === true;
  const handledWraps = useMemo(
    () => handledWrapStorage(kv, memoryOnly),
    [kv, memoryOnly],
  );

  useEffect(() => {
    setLinkstrConfig(
      buildLinkstrConfig({
        nsec,
        fetchRelays: relayUrls,
        preferences,
        inboxCursors,
        storage: linkstrStorage,
        nostrRelays: config.nostrRelays,
        onchainOperator: config.onchainOperator,
        inspector: inspecting,
        handledWraps,
      }),
    );
  }, [
    config.nostrRelays,
    config.onchainOperator,
    handledWraps,
    inboxCursors,
    inspecting,
    nsec,
    relayUrls,
    preferences,
    setLinkstrConfig,
  ]);

  const { muteListSynced, startSyncSettled } = useMuteListSync({
    enabled,
    pubkey,
    retryKey: network.readyCount,
  });

  useOwnLightningAddressClaimDriver(enabled);
  return (
    // The stores open after the people watchers; waiting for one must not hold back the rest.
    <>
      <ProfileSync enabled={enabled} />
      <RelaySync networkEnabled={enabled} />
      <LinkstrInspectorBridge />
      <Suspense fallback={null}>
        <MessagesSync
          networkEnabled={enabled}
          muteListSynced={muteListSynced}
        />
      </Suspense>
      <Suspense fallback={null}>
        <ListingsSync
          networkEnabled={enabled}
          muteListSettled={startSyncSettled}
        />
      </Suspense>
    </>
  );
}
