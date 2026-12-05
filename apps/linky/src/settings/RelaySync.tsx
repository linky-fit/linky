import { useAtomValue } from "@linky-fit/linkstr-react";
import { useRelayDomain } from "@linky-fit/linky-core/react/settings/useRelayDomain";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { nostrRelayUrlsAtom } from "@linky-fit/linky-core/state/messages/relays";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  currentNpubAtom,
  currentNsecAtom,
} from "@linky-fit/linky-core/state/session/session";
import { useCallback, useEffect, useRef } from "react";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { useCurrentRoute, useNavigate } from "../navigation/navigate";
import { paramId, type Route } from "../navigation/routes";

/**
 * Keeps the identity's Nostr relay lists reconciled with the recommended
 * relays and publishes the user's edits; a changed list rebuilds the Nostr
 * runtime, whose outbox keeps every pending send. Mounted inside the people
 * sync, which says when network work may run.
 */
export function RelaySync({
  networkEnabled,
}: {
  readonly networkEnabled: boolean;
}) {
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const { config } = useAtomValue(platformAtom);
  const relayUrls = useAtomValue(nostrRelayUrlsAtom);
  const salt = useAtomValue(deviceSaltAtom);
  const route = useCurrentRoute();
  const { replace } = useNavigate();
  const routeRef = useRef<Route | null>(route);
  useEffect(() => {
    routeRef.current = route;
  }, [route]);
  const replaceRef = useRef(replace);
  useEffect(() => {
    replaceRef.current = replace;
  }, [replace]);
  // Stable, so the relay edits it is given to do not change on every navigation.
  const openRelays = useCallback(() => {
    const from = routeRef.current?.kind;
    if (from === "nostrRelay" || from === "nostrRelayNew")
      replaceRef.current({ kind: "nostrRelays" });
  }, []);
  useRelayDomain({
    currentNpub: useAtomValue(currentNpubAtom),
    currentNsec: useAtomValue(currentNsecAtom),
    networkEnabled,
    selectedRelayUrl:
      route?.kind === "nostrRelay"
        ? (relayUrls.find(
            (url) => paramId("nostrRelay", "id", url, salt) === route.id,
          ) ?? null)
        : null,
    openRelays,
    usesEnvRelays:
      config.nostrRelays.pinnedRelays.length > 0 ||
      config.evoluRelayDefaults.length > 0,
    setStatus,
    t,
  });
  return null;
}
