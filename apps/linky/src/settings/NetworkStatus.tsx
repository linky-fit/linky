import { useAtomValue } from "@linky-fit/linkstr-react";
import { useEvoluStatusSummary } from "@linky-fit/linky-core/react/settings/useEvoluSettings";
import {
  countConnectedRelays,
  overallRelayStatus,
  useRelayHealth,
} from "@linky-fit/linky-core/react/settings/useRelayHealth";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { nostrRelayUrlsAtom } from "@linky-fit/linky-core/state/messages/relays";
import {
  connectionStatus,
  type ConnectionState,
} from "@linky-fit/linky-core/utils/connectionStatus";
import { Row, StatusDot, Text } from "@linky-fit/ui";

/** How many of a list's servers answer, with the list's overall state. */
export function ConnectionCount({
  connected,
  total,
  state,
}: {
  readonly connected: number;
  readonly total: number;
  readonly state: ConnectionState;
}) {
  const { t } = useTranslation();
  return (
    <Row gap="$sm">
      <Text
        variant="label"
        fontWeight="$regular"
        color="$colorMuted"
        numberOfLines={1}
      >
        {`${connected}/${total}`}
      </Text>
      <StatusDot
        tone={connectionStatus[state].tone}
        accessibilityLabel={t(connectionStatus[state].labelKey)}
      />
    </Row>
  );
}

export function NostrRelaysStatus() {
  const relayUrls = useAtomValue(nostrRelayUrlsAtom);
  const health = useRelayHealth();
  return (
    <ConnectionCount
      connected={countConnectedRelays(relayUrls, health)}
      total={relayUrls.length}
      state={overallRelayStatus(relayUrls, health)}
    />
  );
}

export function EvoluStatus() {
  const summary = useEvoluStatusSummary();
  return (
    <ConnectionCount
      connected={summary.evoluConnectedServerCount}
      total={summary.evoluServerUrls.length}
      state={summary.evoluOverallStatus}
    />
  );
}
