import type { InboxCursorsRepository } from "@linky-fit/linksync";
import {
  linkstrConfigAtom,
  useAtomSet,
  useAtomValue,
  type LinkstrConfig,
} from "@linky-fit/linkstr-react";
import React from "react";
import { useInspectorEmissionEnabled } from "../../devtools/inspector/inspectorEnabled";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector/inspector";

import { buildLinkstrConfig as buildCoreLinkstrConfig } from "@linky-fit/linky-core/lib/linkstrConfig";
import { nostrRelayConfig } from "../../utils/nostrRelays";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
import { useInboxCursorsRepository } from "@linky-fit/linky-core/react/useLinksync";

/** `inboxCursors` is null before sign-in, where the cursor stays on this device. */
export const buildLinkstrConfig = (
  currentNsec: string | null,
  fetchRelays: readonly string[],
  inboxCursors: InboxCursorsRepository | null,
  inspectorEnabled: boolean = getInspectorEmissionEnabled(),
): LinkstrConfig | null =>
  buildCoreLinkstrConfig({
    nsec: currentNsec,
    fetchRelays,
    inboxCursors,
    storage: localStorage,
    nostrRelays: nostrRelayConfig,
    inspector: inspectorEnabled,
  });

/** Keeps the linkstr runtime in sync with the active identity and relay list. */
export const useLinkstrConfigSync = ({
  nostrFetchRelays,
}: {
  nostrFetchRelays: readonly string[];
}) => {
  const currentNsec = useAtomValue(currentNsecAtom);
  const inspectorEnabled = useInspectorEmissionEnabled();
  const setLinkstrConfig = useAtomSet(linkstrConfigAtom);
  const inboxCursors = useInboxCursorsRepository();
  React.useEffect(() => {
    setLinkstrConfig(
      buildLinkstrConfig(
        currentNsec,
        nostrFetchRelays,
        inboxCursors,
        inspectorEnabled,
      ),
    );
  }, [
    currentNsec,
    inboxCursors,
    inspectorEnabled,
    nostrFetchRelays,
    setLinkstrConfig,
  ]);
};
