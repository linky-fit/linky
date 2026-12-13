import { useAtomValue } from "@linky-fit/linkstr-react";
import { useRelayDomain } from "@linky-fit/linky-core/react/settings/useRelayDomain";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { nostrRelayUrlsAtom } from "@linky-fit/linky-core/state/messages/relays";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import * as Session from "@linky-fit/linky-core/state/session/session";
import { useCallback, useEffect, useRef } from "react";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { useCurrentRoute, useNavigate } from "../navigation/navigate";
import { paramId } from "../navigation/routes";

export function RelaySync({ networkEnabled }: { networkEnabled: boolean }) {
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const { config } = useAtomValue(platformAtom);
  const urls = useAtomValue(nostrRelayUrlsAtom);
  const salt = useAtomValue(deviceSaltAtom);
  const route = useCurrentRoute();
  const { replace } = useNavigate();
  const nav = useRef({ route, replace });
  useEffect(() => {
    nav.current = { route, replace };
  }, [route, replace]);
  const openRelays = useCallback(() => {
    const k = nav.current.route?.kind;
    if (k === "nostrRelay" || k === "nostrRelayNew")
      nav.current.replace({ kind: "nostrRelays" });
  }, []);
  const selectedRelayUrl =
    route?.kind === "nostrRelay"
      ? (urls.find((u) => paramId("nostrRelay", "id", u, salt) === route.id) ??
        null)
      : null;
  const usesEnvRelays =
    config.nostrRelays.pinnedRelays.length > 0 ||
    config.evoluRelayDefaults.length > 0;
  useRelayDomain({
    currentNpub: useAtomValue(Session.currentNpubAtom),
    currentNsec: useAtomValue(Session.currentNsecAtom),
    networkEnabled,
    selectedRelayUrl,
    openRelays,
    usesEnvRelays,
    setStatus,
    t,
  });
  return null;
}
