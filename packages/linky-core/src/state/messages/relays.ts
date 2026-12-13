import { Atom } from "effect/reactivity";
import { makeNostrRelays } from "../../utils/nostrRelays";
import { loadRecommendedRelays } from "../../utils/recommendedRelays";
import { lazyStateAtom, platformAtom } from "../platform";
import { currentPubkeyAtom } from "../session/session";
import { ownerCommandsAtom } from "../shell/ownerCommands";

/** The cached linky.fit relay recommendation; `useRecommendedRelays` refreshes it. */
export const recommendedRelaysAtom = lazyStateAtom((get) => {
  const { kv, config } = get(platformAtom);
  return loadRecommendedRelays(kv, config.recommendedRelays);
});

/** The identity's Nostr relays, starting from this device's cache of its relay lists. */
export const nostrRelayUrlsAtom = lazyStateAtom((get): string[] => {
  const pubkey = get(currentPubkeyAtom);
  const { kv, config } = get(platformAtom);
  const relays = makeNostrRelays(config.nostrRelays);
  return relays.withRecommendedNostrRelays(
    (pubkey === null ? null : relays.loadCachedRelayLists(kv, pubkey))
      ?.relayUrls ?? [],
    get(recommendedRelaysAtom),
  );
});

/** A separately advertised DM inbox and NIP-65 directions survive general relay edits. */
export const relayPreferencesAtom = lazyStateAtom((get) => {
  const pubkey = get(currentPubkeyAtom);
  const { kv, config } = get(platformAtom);
  const cached =
    pubkey === null
      ? null
      : makeNostrRelays(config.nostrRelays).loadCachedRelayLists(kv, pubkey);
  return { dmRelays: cached?.dmRelays, markers: cached?.markers };
});

/** The relay URL typed on the add-relay page. */
export const newRelayUrlAtom = Atom.keepAlive(Atom.make(""));

/** The relay whose delete was tapped once; a second tap within 5 s deletes it. */
export const pendingRelayDeleteUrlAtom = Atom.keepAlive(
  Atom.make<string | null>(null),
);

export interface RelayCommands {
  readonly saveNewRelay: () => void;
  readonly requestDeleteSelectedRelay: () => void;
}

/** Relay list edits, which publish the lists the relay sync keeps reconciled. */
export const relayCommandsAtom = ownerCommandsAtom<RelayCommands>();
