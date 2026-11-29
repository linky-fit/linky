import {
  linkstrConfigAtom,
  useAtomSet,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import { buildLinkstrConfig } from "@linky-fit/linky-core/lib/linkstrConfig";
import { useContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useProfileCache } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useOwnedLightningAddresses } from "@linky-fit/linky-core/react/profile/useOwnedLightningAddresses";
import { useOwnProfileFromWatch } from "@linky-fit/linky-core/react/profile/useOwnProfileFromWatch";
import { useLinkstrProfileSync } from "@linky-fit/linky-core/react/useLinkstrProfileSync";
import {
  useAccountHydrated,
  useContactsRepository,
  useInboxCursorsRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { useMuteListSync } from "@linky-fit/linky-core/react/useMuteListSync";
import { useSyncedNostrIdentityToAdopt } from "@linky-fit/linky-core/react/useSyncedNostrIdentity";
import { ownedLightningAddressesAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import { nostrRelayUrlsAtom } from "@linky-fit/linky-core/state/messages/relays";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  currentNpubAtom,
  currentNsecAtom,
  currentPubkeyAtom,
} from "@linky-fit/linky-core/state/session/session";
import { useCallback, useEffect } from "react";
import { useCurrentRoute } from "../navigation/navigate";
import { useNetworkReady } from "./useNetworkReady";

/**
 * The signed-in identity's Nostr runtime with the people watchers: the
 * profiles of every contact and the own one, and the mute list. They run once
 * the account is hydrated and its identity settled, while the device is online
 * and the app in the foreground. Also loads the linky.fit addresses the
 * identity owns, which retries on its own.
 */
export function PeopleSync() {
  const { kv, config } = useAtomValue(platformAtom);
  const nsec = useAtomValue(currentNsecAtom);
  const npub = useAtomValue(currentNpubAtom);
  const pubkey = useAtomValue(currentPubkeyAtom);
  const relayUrls = useAtomValue(nostrRelayUrlsAtom);
  const inboxCursors = useInboxCursorsRepository();
  const setLinkstrConfig = useAtomSet(linkstrConfigAtom);
  const hydrated = useAccountHydrated();
  const identityToAdopt = useSyncedNostrIdentityToAdopt(nsec ?? "");
  const network = useNetworkReady();
  const enabled =
    Boolean(nsec) && hydrated && identityToAdopt === null && network.ready;

  useEffect(() => {
    setLinkstrConfig(
      buildLinkstrConfig({
        nsec,
        fetchRelays: relayUrls,
        inboxCursors,
        storage: kv,
        nostrRelays: config.nostrRelays,
        inspector: false,
      }),
    );
  }, [config.nostrRelays, inboxCursors, kv, nsec, relayUrls, setLinkstrConfig]);

  useMuteListSync({ enabled, pubkey, retryKey: network.readyCount });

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
  const setOwned = useAtomSet(ownedLightningAddressesAtom);
  useOwnedLightningAddresses({
    currentNpub: npub,
    currentNsec: nsec,
    serverUrl: config.npubCash.serverUrl,
    setOwnedProfileLightningAddresses: useCallback(
      (addresses: string[]) => setOwned((owned) => ({ ...owned, addresses })),
      [setOwned],
    ),
    setOwnedProfileLightningAddressesLoading: useCallback(
      (loading: boolean) => setOwned((owned) => ({ ...owned, loading })),
      [setOwned],
    ),
  });
  return null;
}
