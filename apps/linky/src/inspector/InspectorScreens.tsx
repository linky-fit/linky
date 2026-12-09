import { describeInspectorRow } from "@linky-fit/linky-core/inspector/inspectorGlossary";
import {
  inspectorLinkIds,
  type CollectedInspectorRow,
} from "@linky-fit/linky-core/inspector/inspectorRows";
import {
  serializeInspectorLogsNdjson,
  type PersistentInspectorLogStats,
} from "@linky-fit/linky-core/inspector/persistentInspectorLogBuffer";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useArmedAction } from "@linky-fit/linky-core/react/useArmedAction";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { formatBytes } from "@linky-fit/linky-core/utils/formatting";
import {
  Button,
  Chip,
  CodeBlock,
  EmptyState,
  ListRow,
  Row,
  Section,
  Sheet,
  Spinner,
  Stack,
  Switch,
  Text,
  TextField,
  TimelineRow,
  type Tone,
} from "@linky-fit/ui";
import * as Clipboard from "expo-clipboard";
import { useEffect, useMemo, useState } from "react";
import { Platform } from "react-native";
import { EvoluDiagnosticsSection } from "../diagnostics/EvoluDiagnosticsSection";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate } from "../navigation/navigate";
import { appInspector } from "./appInspector";
import { saveLogFile } from "./saveLogFile";
import { useInspectorPrefs } from "./useInspector";

const formatAge = (oldestAt: number | null, now: number): string => {
  if (oldestAt === null) return "—";
  const seconds = Math.max(0, Math.floor((now - oldestAt) / 1_000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h`;
};

/** The 24-hour log's size while it records. */
const useLogStats = (logs: boolean): PersistentInspectorLogStats | null => {
  const [stats, setStats] = useState<PersistentInspectorLogStats | null>(null);
  useEffect(() => {
    if (!logs) return;
    let active = true;
    const unsubscribe = appInspector.log.subscribe((next) => {
      if (active) setStats(next);
    });
    void appInspector.log.initialize().then(
      (next) => {
        if (active) setStats(next);
      },
      () => undefined,
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [logs]);
  return logs ? stats : null;
};

/** Turns the live inspector, the 24-hour log and the Evolu diagnostics log on or off, downloads them, and clears the 24-hour log. */
export function InspectorSettingsScreen() {
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const { push } = useNavigate();
  const { live, logs } = useInspectorPrefs();
  const stats = useLogStats(logs);
  const [busy, setBusy] = useState<"download" | "clear" | null>(null);
  const clearAction = useArmedAction(() => pushToast(t("deleteArmedHint")));
  const statsLabel = stats
    ? t("nostrInspectorLogsStats")
        .replace("{count}", String(stats.rowCount))
        .replace("{size}", formatBytes(stats.totalSize))
        .replace("{age}", formatAge(stats.oldestAt, Date.now()))
    : t("nostrInspectorLogsLoading");
  const run = async (
    action: "download" | "clear",
    work: () => Promise<void>,
    done: "nostrInspectorLogsDownloaded" | "nostrInspectorLogsCleared",
  ) => {
    setBusy(action);
    try {
      await work();
      pushToast(t(done));
    } catch {
      pushToast(t("nostrInspectorLogsError"));
    } finally {
      setBusy(null);
    }
  };
  const logActionsDisabled = !logs || busy !== null || !stats?.rowCount;
  return (
    <AppScreen route={{ kind: "advancedInspector" }}>
      <Stack gap="$lg">
        <Section>
          <ListRow
            icon="Bug"
            title={t("nostrInspector")}
            testID="inspector-live"
            trailing={
              <Switch
                accessibilityLabel={t("nostrInspector")}
                value={live}
                onValueChange={appInspector.setLiveEnabled}
              />
            }
          />
          <ListRow
            icon="Eye"
            title={t("openNostrInspector")}
            testID="open-advancedInspectorTimeline"
            onPress={() => push({ kind: "advancedInspectorTimeline" })}
          />
        </Section>
        <Section>
          <ListRow
            icon="FileText"
            title={t("nostrInspectorLogs")}
            description={logs ? statsLabel : undefined}
            testID="inspector-logs"
            trailing={
              <Switch
                accessibilityLabel={t("nostrInspectorLogs")}
                value={logs}
                onValueChange={appInspector.setLogsEnabled}
              />
            }
          />
          <ListRow
            icon="Download"
            title={t("downloadNostrInspectorLogs")}
            testID="inspector-download"
            trailing={busy === "download" ? <Spinner /> : null}
            disabled={logActionsDisabled}
            onPress={() =>
              void run(
                "download",
                async () => {
                  await saveLogFile({
                    name: "inspector-logs",
                    extension: "ndjson",
                    type: "application/x-ndjson",
                    text: serializeInspectorLogsNdjson([
                      ...(await appInspector.log.rows()),
                    ]),
                    title: t("nostrInspectorLogs"),
                  });
                },
                "nostrInspectorLogsDownloaded",
              )
            }
          />
          <ListRow
            icon="Trash2"
            title={t("clearNostrInspectorLogs")}
            testID="inspector-clear"
            destructive={clearAction.armed}
            trailing={busy === "clear" ? <Spinner /> : null}
            disabled={logActionsDisabled}
            onPress={() =>
              clearAction.confirm(
                () =>
                  void run(
                    "clear",
                    appInspector.log.clear,
                    "nostrInspectorLogsCleared",
                  ),
              )
            }
          />
        </Section>
        <EvoluDiagnosticsSection />
        {Platform.OS === "web" ? (
          <Section>
            <ListRow
              icon="FlaskConical"
              title={t("pushDebug")}
              testID="inspector-push-debug"
              onPress={() => push({ kind: "advancedPushDebug" })}
            />
          </Section>
        ) : null}
      </Stack>
    </AppScreen>
  );
}

const channelTone = (channel: string): Tone =>
  channel.startsWith("nostr")
    ? "accent"
    : channel.startsWith("cashu")
      ? "warning"
      : channel.startsWith("evolu")
        ? "info"
        : "neutral";

const formatTime = (at: number): string => {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return String(at);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}.${String(date.getMilliseconds()).padStart(3, "0")}`;
};

const searchTextOf = (row: CollectedInspectorRow): string =>
  `${row.tag}\n${row.summary}\n${JSON.stringify(row.links)}\n${JSON.stringify(row.context ?? {})}\n${JSON.stringify(row.payload ?? null)}`.toLocaleLowerCase();

const newestFirst = (rows: ReadonlyArray<CollectedInspectorRow>) =>
  [...rows].sort((left, right) => right.at - left.at || right.id - left.id);

/** The rows the live inspector holds, kept current. */
const useInspectorRows = (): ReadonlyArray<CollectedInspectorRow> => {
  const [rows, setRows] = useState(() =>
    newestFirst(appInspector.store.query().rows),
  );
  useEffect(
    () =>
      appInspector.store.subscribe(() =>
        setRows(newestFirst(appInspector.store.query().rows)),
      ),
    [],
  );
  return rows;
};

/** What the app did, newest first: filter by channel or text, open a row for its detail and the rows it shares an id with. */
export function InspectorTimelineScreen() {
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const { live } = useInspectorPrefs();
  const rows = useInspectorRows();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<CollectedInspectorRow | null>(null);
  const [relatedTo, setRelatedTo] = useState<ReadonlySet<string> | null>(null);
  const clearAction = useArmedAction(() => pushToast(t("deleteArmedHint")));
  const channels = useMemo(
    () => [...new Set(rows.map((row) => row.channel))].sort(),
    [rows],
  );
  const shown = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return rows.filter(
      (row) =>
        !hidden.has(row.channel) &&
        (needle === "" || searchTextOf(row).includes(needle)) &&
        (relatedTo === null ||
          inspectorLinkIds(row.links).some((id) => relatedTo.has(id))),
    );
  }, [hidden, query, relatedTo, rows]);
  const toggleChannel = (channel: string) =>
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(channel)) next.delete(channel);
      else next.add(channel);
      return next;
    });
  return (
    <AppScreen
      route={{ kind: "advancedInspectorTimeline" }}
      trailing={
        <Button
          size="sm"
          variant={clearAction.armed ? "danger" : "ghost"}
          testID="timeline-clear"
          onPress={() => clearAction.confirm(appInspector.store.clear)}
        >
          {t("clearNostrInspectorLogs")}
        </Button>
      }
    >
      <Stack gap="$md">
        {live ? null : (
          <Text color="$colorMuted" testID="timeline-off">
            The live inspector is off; it records nothing.
          </Text>
        )}
        <TextField
          label="Filter rows"
          hideLabel
          role="searchbox"
          placeholder="Filter tag, summary, link id, or payload…"
          testID="timeline-filter"
          value={query}
          onChangeText={setQuery}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Row flexWrap="wrap" gap="$sm">
          {channels.map((channel) => (
            <Chip
              key={channel}
              label={channel}
              selected={!hidden.has(channel)}
              onPress={() => toggleChannel(channel)}
            />
          ))}
          {relatedTo === null ? null : (
            <Chip
              label="Related only ×"
              selected
              onPress={() => setRelatedTo(null)}
            />
          )}
        </Row>
        {shown.length === 0 ? (
          <EmptyState title="No inspector rows" />
        ) : (
          <Stack gap="$none" testID="timeline">
            {shown.map((row) => (
              <TimelineRow
                key={row.id}
                time={formatTime(row.at)}
                channel={row.channel}
                tag={row.tag}
                summary={row.summary}
                tone={channelTone(row.channel)}
                selected={selected?.id === row.id}
                testID="timeline-row"
                onPress={() => setSelected(row)}
              />
            ))}
          </Stack>
        )}
      </Stack>
      <Sheet
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        title={selected?.tag ?? ""}
      >
        {selected ? (
          <Stack gap="$md" testID="timeline-detail">
            <Text>{selected.summary}</Text>
            <Text variant="caption" color="$colorMuted">
              {`${selected.channel} · ${new Date(selected.at).toISOString()}`}
            </Text>
            <Text variant="caption">{describeInspectorRow(selected)}</Text>
            {Object.entries(selected.links).map(([label, value]) => (
              <Text key={label} mono variant="caption">
                {`${label}: ${Array.isArray(value) ? value.join(", ") : value}`}
              </Text>
            ))}
            {Object.entries(selected.context ?? {}).map(([label, value]) => (
              <Text key={label} mono variant="caption" color="$colorMuted">
                {`${label}: ${value}`}
              </Text>
            ))}
            <CodeBlock testID="inspector-payload">
              {JSON.stringify(selected.payload ?? null, null, 2)}
            </CodeBlock>
            <Row gap="$sm" flexWrap="wrap">
              <Button
                variant="secondary"
                size="sm"
                disabled={inspectorLinkIds(selected.links).length === 0}
                onPress={() => {
                  setRelatedTo(new Set(inspectorLinkIds(selected.links)));
                  setSelected(null);
                }}
              >
                Show related
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon="Copy"
                onPress={() =>
                  void Clipboard.setStringAsync(
                    JSON.stringify(selected, null, 2),
                  ).then((copied) =>
                    pushToast(t(copied ? "copiedToClipboard" : "copyFailed")),
                  )
                }
              >
                {t("copy")}
              </Button>
            </Row>
          </Stack>
        ) : null}
      </Sheet>
    </AppScreen>
  );
}
