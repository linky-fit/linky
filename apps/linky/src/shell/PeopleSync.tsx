import {
  linkstrConfigAtom,
  useAtomSet,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import { buildLinkstrConfig } from "@linky-fit/linky-core/lib/linkstrConfig";
import { useContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useProfileCache } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useNpubNip05Cleanup } from "@linky-fit/linky-core/react/profile/useNpubNip05Cleanup";
import { useOwnLightningAddressClaimResume } from "@linky-fit/linky-core/react/profile/ownAddressClaim";
import { useOwnProfileFromWatch } from "@linky-fit/linky-core/react/profile/useOwnProfileFromWatch";
import { useLinkstrProfileSync } from "@linky-fit/linky-core/react/useLinkstrProfileSync";
import {
  useAccountHydrated,
  useContactsRepository,
  useInboxCursorsRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { useMuteListSync } from "@linky-fit/linky-core/react/useMuteListSync";
import { useSyncedNostrIdentityToAdopt } from "@linky-fit/linky-core/react/useSyncedNostrIdentity";
import { nostrRelayUrlsAtom } from "@linky-fit/linky-core/state/messages/relays";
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

/**
 * The signed-in identity's Nostr runtime with the people watchers: the
 * profiles of every contact and the own one, the mute list, the messaging
 * engine and the listings documents. They run once the account is hydrated and its identity settled,
 * while the device is online and the app in the foreground.
 */
export function PeopleSync() {
  const { kv, config } = useAtomValue(platformAtom);
  const nsec = useAtomValue(currentNsecAtom);
  const npub = useAtomValue(currentNpubAtom);
  const pubkey = useAtomValue(currentPubkeyAtom);
  const relayUrls = useAtomValue(nostrRelayUrlsAtom);
  const inboxCursors = useInboxCursorsRepository();
  const setLinkstrConfig = useAtomSet(linkstrConfigAtom);
  const inspecting = useInspectorPrefs().emitting;
  const hydrated = useAccountHydrated();
  const identityToAdopt = useSyncedNostrIdentityToAdopt(nsec ?? "");
  const network = useNetworkReady();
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
        inboxCursors,
        storage: linkstrStorage,
        nostrRelays: config.nostrRelays,
        inspector: inspecting,
        handledWraps,
      }),
    );
  }, [
    config.nostrRelays,
    handledWraps,
    inboxCursors,
    inspecting,
    nsec,
    relayUrls,
    setLinkstrConfig,
  ]);

  const { muteListSynced, startSyncSettled } = useMuteListSync({
    enabled,
    pubkey,
    retryKey: network.readyCount,
  });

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
  useNpubNip05Cleanup({ currentNpub: npub, enabled });
  useOwnLightningAddressClaimResume(enabled);
  return (
    // The stores open after the people watchers; waiting for one must not hold back the rest.
    <>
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
