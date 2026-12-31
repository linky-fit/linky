import { OutboxStore } from "@linky-fit/linkstr";
import { Deferred, Effect, Layer } from "effect";
import { useCallAdvertisement } from "../calls/preferences";
import { useCalling } from "../calls/system";
import { diagnosticsEnabled } from "@linky-fit/linky-core/diagnostics/diagnosticsLog";
import {
  linkstrConfigAtom,
  useAtomMount,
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
  useAwaitingFirstHydration,
  useContactsRepository,
  useInboxCursorsRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { useMuteListSync } from "@linky-fit/linky-core/react/useMuteListSync";
import { useSyncedNostrIdentityToAdopt } from "@linky-fit/linky-core/react/useSyncedNostrIdentity";
import {
  nostrRelayUrlsAtom,
  relayPreferencesAtom,
} from "@linky-fit/linky-core/state/messages/relays";
import { connectedAppsServerAtom } from "@linky-fit/linky-core/state/connectedApps/server";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { evoluAtom } from "@linky-fit/linky-core/state/session/evolu";
import {
  currentNpubAtom,
  currentNsecAtom,
  externalSignerAtom,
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
import { subscribeRelayWakeups } from "../platform/wakeups";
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

/** Answers the connected apps, also in a background tab, where the user tends to be while using one. */
function ConnectedAppsSync() {
  useAtomMount(connectedAppsServerAtom);
  return null;
}

/**
 * The signed-in identity's Nostr runtime with the people watchers: the
 * profiles of every contact and the own one, the mute list, the messaging
 * engine and the listings documents. They run once the account is hydrated and its identity settled,
 * while the device is online and the app in the foreground or in a native call.
 */
export function PeopleSync({ active }: { readonly active: boolean }) {
  const { kv, config } = useAtomValue(platformAtom);
  const signer = useAtomValue(externalSignerAtom);
  const nsec = useAtomValue(currentNsecAtom);
  const pubkey = useAtomValue(currentPubkeyAtom);
  const relayUrls = useAtomValue(nostrRelayUrlsAtom);
  const preferences = useAtomValue(relayPreferencesAtom);
  const inboxCursors = useInboxCursorsRepository();
  const setLinkstrConfig = useAtomSet(linkstrConfigAtom);
  const inspecting = useInspectorPrefs().emitting || diagnosticsEnabled();
  const identityToAdopt = useSyncedNostrIdentityToAdopt(nsec ?? "");
  const network = useNetworkReady(useCalling());
  const canDeliver = active && identityToAdopt === null;
  const enabled = Boolean(pubkey) && canDeliver && network.ready;
  const hydrated = useAccountHydrated();
  const awaitingFirstHydration = useAwaitingFirstHydration();
  // Like a site login, apps need only the settled identity, not the account's data.
  const servesApps =
    identityToAdopt === null && (hydrated || !awaitingFirstHydration);

  const memoryOnly = useAtomValue(evoluAtom)?.memoryOnly === true;
  const handledWraps = useMemo(
    () => handledWrapStorage(kv, memoryOnly),
    [kv, memoryOnly],
  );

  // Signing a login also starts the outbox. Let it queue writes, then release delivery without interrupting the login.
  const outboxReady = useMemo(
    () => (pubkey ? Deferred.makeUnsafe<void>() : null),
    [pubkey],
  );
  useEffect(() => {
    if (outboxReady && canDeliver)
      Deferred.doneUnsafe(outboxReady, Effect.void);
  }, [canDeliver, outboxReady]);
  useEffect(() => () => setLinkstrConfig(null), [setLinkstrConfig]);
  useEffect(() => {
    const runtime = buildLinkstrConfig({
      nsec,
      signer,
      fetchRelays: relayUrls,
      preferences,
      inboxCursors,
      storage: linkstrStorage,
      nostrRelays: config.nostrRelays,
      onchainOperator: config.onchainOperator,
      inspector: inspecting,
      handledWraps,
    });
    if (!outboxReady || !runtime?.outboxStore) {
      setLinkstrConfig(runtime);
      return;
    }
    const outboxStore = Layer.effect(
      OutboxStore,
      Effect.map(OutboxStore, (store) => ({
        ...store,
        loadAll: Effect.andThen(Deferred.await(outboxReady), store.loadAll),
      })),
    ).pipe(Layer.provide(runtime.outboxStore));
    setLinkstrConfig({
      ...runtime,
      outboxStore,
      subscribeWakeups: subscribeRelayWakeups,
    });
  }, [
    outboxReady,
    config.nostrRelays,
    config.onchainOperator,
    handledWraps,
    inboxCursors,
    inspecting,
    nsec,
    signer,
    relayUrls,
    preferences,
    setLinkstrConfig,
  ]);

  const { muteListSynced, startSyncSettled } = useMuteListSync({
    enabled,
    pubkey,
    retryKey: network.readyCount,
  });

  useOwnLightningAddressClaimDriver(enabled && !signer);
  return (
    <>
      {servesApps && <ConnectedAppsSync />}
      {/* The stores open after the people watchers; waiting for one must not hold back the rest. */}
      {active && (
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
      )}
    </>
  );
}
