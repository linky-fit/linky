import {
  identityFromNsec,
  RelayListEntry,
  RelayListsDraft,
} from "@linky-fit/linkstr";
import {
  useAtom,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import { Exit } from "effect";
import React from "react";
import { makeNostrRelays, relayIdentity } from "../../utils/nostrRelays";
import { platformAtom } from "../../state/platform";
import {
  newRelayUrlAtom,
  nostrRelayUrlsAtom,
  pendingRelayDeleteUrlAtom,
  relayCommandsAtom,
  relayPreferencesAtom,
} from "../../state/messages/relays";
import { useProvideOwnerCommands } from "../../react/useProvideOwnerCommands";
import { useRecommendedRelays } from "./useRecommendedRelays";
import { nowSeconds } from "../../utils/time";
import type { Translate } from "../../i18n/index";

import { reportAppLog } from "../../inspector/appLog";
interface UseRelayDomainParams {
  currentNpub: string | null;
  currentNsec: string | null;
  networkEnabled: boolean;
  /** The relay whose screen is open, which a delete removes; null elsewhere. */
  selectedRelayUrl: string | null;
  /** Opens the relay list, as a saved or deleted relay leaves the user. */
  openRelays: () => void;
  /** The build points at local services, so the recommendation is never fetched. */
  usesEnvRelays: boolean;
  setStatus: (value: string | null) => void;
  t: Translate;
}

interface UseRelayDomainResult {
  canSaveNewRelay: boolean;
  isRecommendedRelay: (url: string) => boolean;
  newRelayUrl: string;
  pendingRelayDeleteUrl: string | null;
  relayUrls: string[];
  requestDeleteSelectedRelay: () => void;
  saveNewRelay: () => void;
  selectedRelayUrl: string | null;
  setNewRelayUrl: React.Dispatch<React.SetStateAction<string>>;
}

function haveSameRelayUrls(
  isRelayUrl: (url: string) => boolean,
  left: readonly string[],
  right: readonly string[],
): boolean {
  const rightIds = new Set(right.filter(isRelayUrl).map(relayIdentity));
  const leftIds = new Set(left.filter(isRelayUrl).map(relayIdentity));
  return (
    leftIds.size === rightIds.size &&
    [...leftIds].every((id) => rightIds.has(id))
  );
}

function relayProfileSyncKey(npub: string, urls: readonly string[]): string {
  return `${npub}|${Array.from(
    new Set(urls.map((relay) => relay.trim()).filter(Boolean)),
  )
    .sort()
    .join(",")}`;
}

export const useRelayDomain = ({
  currentNpub,
  currentNsec,
  networkEnabled,
  selectedRelayUrl,
  openRelays,
  usesEnvRelays,
  setStatus,
  t,
}: UseRelayDomainParams): UseRelayDomainResult => {
  const [newRelayUrl, setNewRelayUrl] = useAtom(newRelayUrlAtom);
  const { kv, config } = useAtomValue(platformAtom);
  const relays = React.useMemo(
    () => makeNostrRelays(config.nostrRelays),
    [config.nostrRelays],
  );
  const { isRelayUrl } = relays;

  // Hex pubkey derived synchronously from the nsec (currentNpub arrives a
  // render later), so the cache below is usable from the very first render.
  const cachePubkey = React.useMemo(() => {
    const nsec = (currentNsec ?? "").trim();
    if (!nsec) return null;
    return identityFromNsec(nsec)?.pubkey ?? null;
  }, [currentNsec]);

  const { recommendedRelays, unretireNostrRelay } = useRecommendedRelays(
    networkEnabled,
    usesEnvRelays,
  );

  // Keeps the array identity while the relays stay the same, because a new
  // array rebuilds the Nostr runtime and replays the inbox.
  const [preferences, setPreferences] = useAtom(relayPreferencesAtom);
  const [relayUrls, setRelayUrls] = useAtom(nostrRelayUrlsAtom);
  const updateRelayUrls = React.useCallback(
    (urls: readonly string[]) => {
      const next = relays.withRecommendedNostrRelays(urls, recommendedRelays);
      setRelayUrls((current) =>
        haveSameRelayUrls(isRelayUrl, current, next) ? current : next,
      );
    },
    [isRelayUrl, recommendedRelays, relays, setRelayUrls],
  );

  React.useEffect(() => {
    updateRelayUrls([
      ...((cachePubkey === null
        ? null
        : relays.loadCachedRelayLists(kv, cachePubkey)
      )?.relayUrls ?? []),
    ]);
  }, [cachePubkey, kv, relays, updateRelayUrls]);

  const isRecommendedRelay = React.useCallback(
    (url: string) => relays.isRecommendedNostrRelay(url, recommendedRelays),
    [recommendedRelays, relays],
  );

  const persistLocalRelayUrls = React.useCallback(
    (urls: readonly string[]) => {
      if (cachePubkey === null) return;
      const nowSec = nowSeconds();
      relays.saveCachedRelayLists(kv, cachePubkey, {
        ...preferences,
        relayUrls: urls,
        relaysUpdatedAt: nowSec,
        dmRelaysUpdatedAt: nowSec,
      });
    },
    [cachePubkey, kv, relays, preferences],
  );
  const [pendingRelayDeleteUrl, setPendingRelayDeleteUrl] = useAtom(
    pendingRelayDeleteUrlAtom,
  );
  React.useEffect(() => {
    if (!pendingRelayDeleteUrl) return;
    const timeoutId = setTimeout(() => {
      setPendingRelayDeleteUrl(null);
    }, 5000);
    return () => clearTimeout(timeoutId);
  }, [pendingRelayDeleteUrl, setPendingRelayDeleteUrl]);

  const { publishRelayLists, fetchOwnRelayLists } = useLinkstrCommands();

  const publishNostrRelayLists = React.useCallback(
    async (urls: string[], prefs = preferences) => {
      if (!currentNsec) throw new Error("Missing nsec");

      const unique = Array.from(new Set(urls.map((url) => url.trim()))).filter(
        isRelayUrl,
      );

      const exit = await publishRelayLists(
        new RelayListsDraft({
          relays: unique.map(
            (relay) =>
              new RelayListEntry({
                relay,
                marker: prefs.markers?.[relayIdentity(relay)] ?? null,
              }),
          ),
          dmRelays: prefs.dmRelays?.length ? prefs.dmRelays : unique,
        }),
      );
      if (Exit.isFailure(exit)) {
        throw new Error("relay list publish failed");
      }
      return exit.value;
    },
    [currentNsec, isRelayUrl, publishRelayLists, preferences],
  );

  const relayProfileSyncForNpubRef = React.useRef<string | null>(null);
  const [syncAttempt, retrySync] = React.useReducer((n: number) => n + 1, 0);

  React.useEffect(() => {
    if (!networkEnabled) return;
    if (!currentNpub || !currentNsec) return;

    const relaySyncKey = relayProfileSyncKey(currentNpub, relayUrls);
    if (relayProfileSyncForNpubRef.current === relaySyncKey) return;

    let cancelled = false;
    let publishing = false;
    let retryTimeout: ReturnType<typeof setTimeout> | undefined;

    const run = async () => {
      try {
        const exit = await fetchOwnRelayLists();
        if (Exit.isFailure(exit)) {
          throw new Error("relay list fetch failed");
        }
        const lists = exit.value;

        const relayListUrls = Array.from(
          new Set((lists.relays ?? []).map((entry) => entry.relay)),
        );
        const inboxRelayUrls = Array.from(new Set(lists.dmRelays ?? [])).filter(
          isRelayUrl,
        );
        const publishedUrls = relayListUrls;

        if (cancelled) return;

        const cached =
          cachePubkey === null
            ? null
            : relays.loadCachedRelayLists(kv, cachePubkey);
        // A relay can serve lists older than the ones this device last saved.
        const source =
          publishedUrls.length === 0 ||
          (cached !== null &&
            (lists.relaysUpdatedAt ?? 0) < (cached.relaysUpdatedAt ?? 0))
            ? (cached?.relayUrls ?? [])
            : publishedUrls;
        const urls = relays.withRecommendedNostrRelays(
          source,
          recommendedRelays,
        );

        const markers = Object.fromEntries(
          (lists.relays ?? []).flatMap(({ relay, marker }) =>
            marker === null ? [] : [[relayIdentity(relay), marker] as const],
          ),
        );
        const separate =
          inboxRelayUrls.length > 0 &&
          !haveSameRelayUrls(isRelayUrl, inboxRelayUrls, relayListUrls);
        const nextPreferences = {
          markers:
            (lists.relaysUpdatedAt ?? 0) < (cached?.relaysUpdatedAt ?? 0)
              ? cached?.markers
              : markers,
          dmRelays:
            (lists.dmRelaysUpdatedAt ?? 0) < (cached?.dmRelaysUpdatedAt ?? 0)
              ? cached?.dmRelays
              : separate
                ? inboxRelayUrls
                : undefined,
        };
        if (
          haveSameRelayUrls(isRelayUrl, relayListUrls, urls) &&
          lists.dmRelays !== null &&
          haveSameRelayUrls(
            isRelayUrl,
            inboxRelayUrls,
            nextPreferences.dmRelays ?? urls,
          )
        ) {
          if (cachePubkey !== null) {
            relays.saveCachedRelayLists(kv, cachePubkey, {
              ...nextPreferences,
              relayUrls: urls,
              relaysUpdatedAt: Math.max(
                lists.relaysUpdatedAt ?? 0,
                cached?.relaysUpdatedAt ?? 0,
              ),
              dmRelaysUpdatedAt: Math.max(
                lists.dmRelaysUpdatedAt ?? 0,
                cached?.dmRelaysUpdatedAt ?? 0,
              ),
            });
          }
        } else {
          publishing = true;
          // Publish before changing state: changing relays rebuilds the runtime
          // and interrupts any in-flight publish on the previous runtime.
          const receipt = await publishNostrRelayLists(urls, nextPreferences);
          if (cancelled) return;
          if (cachePubkey !== null) {
            relays.saveCachedRelayLists(kv, cachePubkey, {
              ...nextPreferences,
              relayUrls: urls,
              relaysUpdatedAt: receipt.relayList.sentAt,
              dmRelaysUpdatedAt: receipt.dmRelayList.sentAt,
            });
          }
          reportAppLog({
            tag: "relayList.reconciled",
            summary:
              "Published the Nostr relay lists with the recommended relays",
            links: {
              wrap: [receipt.relayList.eventId, receipt.dmRelayList.eventId],
            },
            payload: { relayUrls: urls, previousRelayUrls: publishedUrls },
          });
        }

        // Record before updateRelayUrls: the state change re-runs this effect,
        // and the recorded key makes that follow-up run a no-op.
        relayProfileSyncForNpubRef.current = relayProfileSyncKey(
          currentNpub,
          urls,
        );
        setPreferences((previous) =>
          JSON.stringify(previous.dmRelays) ===
            JSON.stringify(nextPreferences.dmRelays) &&
          JSON.stringify(previous.markers ?? {}) ===
            JSON.stringify(nextPreferences.markers ?? {})
            ? previous
            : nextPreferences,
        );
        updateRelayUrls(urls);
      } catch (e) {
        if (cancelled) return;
        relayProfileSyncForNpubRef.current = null;
        if (publishing) {
          retryTimeout = setTimeout(retrySync, 30_000);
        }
        reportAppLog({
          tag: "relayList.syncFailed",
          summary: "Relay list sync from relays failed",
          payload: { error: e },
        });
      }
    };

    void run();
    return () => {
      cancelled = true;
      clearTimeout(retryTimeout);
    };
  }, [
    cachePubkey,
    currentNpub,
    currentNsec,
    fetchOwnRelayLists,
    isRelayUrl,
    kv,
    networkEnabled,
    publishNostrRelayLists,
    recommendedRelays,
    relayUrls,
    relays,
    syncAttempt,
    setPreferences,
    updateRelayUrls,
  ]);

  const saveNewRelay = React.useCallback(() => {
    const url = newRelayUrl.trim();
    if (!url) {
      setStatus(`${t("errorPrefix")}: ${t("fillAtLeastOne")}`);
      return;
    }

    if (!isRelayUrl(url)) {
      setStatus(`${t("errorPrefix")}: ${t("invalidRelayUrl")}`);
      return;
    }

    const already = relayUrls.some(
      (u) => relayIdentity(u) === relayIdentity(url),
    );
    if (already) {
      openRelays();
      return;
    }

    const nextUrls = [...relayUrls, url];
    unretireNostrRelay(
      (retired) => relayIdentity(retired) === relayIdentity(url),
    );
    if (currentNpub) {
      relayProfileSyncForNpubRef.current = relayProfileSyncKey(
        currentNpub,
        nextUrls,
      );
    }
    setRelayUrls(nextUrls);
    persistLocalRelayUrls(nextUrls);
    void publishNostrRelayLists(nextUrls).catch((e) => {
      reportAppLog({
        tag: "relayList.publishFailed",
        summary: "Publishing the relay list failed",
        payload: { error: e, relayCount: nextUrls.length },
      });
    });

    setNewRelayUrl("");
    openRelays();
  }, [
    currentNpub,
    isRelayUrl,
    newRelayUrl,
    openRelays,
    persistLocalRelayUrls,
    publishNostrRelayLists,
    relayUrls,
    setNewRelayUrl,
    setRelayUrls,
    setStatus,
    t,
    unretireNostrRelay,
  ]);

  const requestDeleteSelectedRelay = React.useCallback(() => {
    if (!selectedRelayUrl) return;
    if (isRecommendedRelay(selectedRelayUrl)) return;
    if (relayUrls.length <= 1) {
      setStatus(`${t("errorPrefix")}: ${t("fillAtLeastOne")}`);
      return;
    }

    if (pendingRelayDeleteUrl === selectedRelayUrl) {
      const nextUrls = relayUrls.filter((u) => u !== selectedRelayUrl);
      if (currentNpub) {
        relayProfileSyncForNpubRef.current = relayProfileSyncKey(
          currentNpub,
          nextUrls,
        );
      }
      setRelayUrls(nextUrls);
      persistLocalRelayUrls(nextUrls);
      setPendingRelayDeleteUrl(null);
      void publishNostrRelayLists(nextUrls).catch((e) => {
        reportAppLog({
          tag: "relayList.publishFailed",
          summary: "Publishing the relay list failed",
          payload: { error: e, relayCount: nextUrls.length },
        });
      });
      openRelays();
      return;
    }

    setPendingRelayDeleteUrl(selectedRelayUrl);
    setStatus(t("deleteArmedHint"));
  }, [
    currentNpub,
    isRecommendedRelay,
    openRelays,
    pendingRelayDeleteUrl,
    persistLocalRelayUrls,
    publishNostrRelayLists,
    relayUrls,
    selectedRelayUrl,
    setPendingRelayDeleteUrl,
    setRelayUrls,
    setStatus,
    t,
  ]);

  const canSaveNewRelay = isRelayUrl(newRelayUrl.trim());
  useProvideOwnerCommands(relayCommandsAtom, {
    requestDeleteSelectedRelay,
    saveNewRelay,
  });

  return {
    canSaveNewRelay,
    isRecommendedRelay,
    newRelayUrl,
    pendingRelayDeleteUrl,
    relayUrls,
    requestDeleteSelectedRelay,
    saveNewRelay,
    selectedRelayUrl,
    setNewRelayUrl,
  };
};
