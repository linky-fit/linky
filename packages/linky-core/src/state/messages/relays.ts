import { makeNostrRelays } from "../../utils/nostrRelays";
import { loadRecommendedRelays } from "../../utils/recommendedRelays";
import { keep, lazyStateAtom, platformAtom } from "../platform";
import { currentPubkeyAtom } from "../session/session";
import { ownerCommandsAtom } from "../shell/ownerCommands";
export const recommendedRelaysAtom = lazyStateAtom((get) => {
  const { kv, config } = get(platformAtom);
  return loadRecommendedRelays(kv, config.recommendedRelays);
});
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
export const newRelayUrlAtom = keep("");
export const pendingRelayDeleteUrlAtom = keep<string | null>(null);
export const relayCommandsAtom = ownerCommandsAtom<{
  readonly saveNewRelay: () => void;
  readonly requestDeleteSelectedRelay: () => void;
}>();
