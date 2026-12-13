import {
  inspectorEventsAtom,
  inspectorHandlerAtom,
  useAtomMount,
  useAtomSet,
} from "@linky-fit/linkstr-react";
import { diagnosticsEnabled } from "@linky-fit/linky-core/diagnostics/diagnosticsLog";
import { diagLinkstrEvent } from "@linky-fit/linky-core/diagnostics/evoluDiagnostics";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { reportInspectorRows } from "@linky-fit/linky-core/inspector/inspector";
import { describeInspectorRow } from "@linky-fit/linky-core/inspector/inspectorGlossary";
import {
  inspectorLinkIds,
  type CollectedInspectorRow,
} from "@linky-fit/linky-core/inspector/inspectorRows";
import { linkstrEventToRow } from "@linky-fit/linky-core/inspector/linkstrRows";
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
import { useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import { EvoluDiagnosticsSection } from "../diagnostics/EvoluDiagnosticsSection";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate, useReadCurrentRoute } from "../navigation/navigate";
import { useNetworkReady } from "../shell/useNetworkReady";
import { appInspector, useInspectorPrefs } from "./appInspector";
import { saveLogFile } from "./saveLogFile";

const formatAge = (oldestAt: number | null, now: number): string => {
  if (oldestAt === null) return "—";
  const s = Math.max(0, Math.floor((now - oldestAt) / 1_000));
  return s < 60
    ? `${s}s`
    : s < 3600
      ? `${Math.floor(s / 60)}m`
      : `${Math.floor(s / 3600)}h`;
};

const channelTone = (c: string): Tone =>
  c.startsWith("nostr")
    ? "accent"
    : c.startsWith("cashu")
      ? "warning"
      : c.startsWith("evolu")
        ? "info"
        : "neutral";

const formatTime = (at: number): string => {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return String(at);
  const p = (v: number, n = 2) => String(v).padStart(n, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
};

const newestFirst = (rows: ReadonlyArray<CollectedInspectorRow>) =>
  [...rows].sort((a, b) => b.at - a.at || b.id - a.id);

export function InspectorSettingsScreen() {
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const { push } = useNavigate();
  const { live, logs } = useInspectorPrefs();
  const [stats, setStats] = useState<PersistentInspectorLogStats | null>(null);
  const [busy, setBusy] = useState<"download" | "clear" | null>(null);
  const clearAction = useArmedAction(() => pushToast(t("deleteArmedHint")));

  useEffect(() => {
    if (!logs) return;
    let active = true;
    const set = (n: PersistentInspectorLogStats) => active && setStats(n);
    const unsub = appInspector.log.subscribe(set);
    void appInspector.log.initialize().then(set, () => undefined);
    return () => {
      active = false;
      unsub();
    };
  }, [logs]);

  const activeStats = logs ? stats : null;
  const statsLabel = activeStats
    ? t("nostrInspectorLogsStats")
        .replace("{count}", String(activeStats.rowCount))
        .replace("{size}", formatBytes(activeStats.totalSize))
        .replace("{age}", formatAge(activeStats.oldestAt, Date.now()))
    : t("nostrInspectorLogsLoading");
  const run = async (
    a: "download" | "clear",
    work: () => Promise<void>,
    done: "nostrInspectorLogsDownloaded" | "nostrInspectorLogsCleared",
  ) => {
    setBusy(a);
    try {
      await work();
      pushToast(t(done));
    } catch {
      pushToast(t("nostrInspectorLogsError"));
    } finally {
      setBusy(null);
    }
  };
  const disabled = !logs || busy !== null || !activeStats?.rowCount;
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
            disabled={disabled}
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
            disabled={disabled}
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

export function InspectorTimelineScreen() {
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const { live } = useInspectorPrefs();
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
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<CollectedInspectorRow | null>(null);
  const [relatedTo, setRelatedTo] = useState<ReadonlySet<string> | null>(null);
  const clearAction = useArmedAction(() => pushToast(t("deleteArmedHint")));
  const channels = useMemo(
    () => [...new Set(rows.map((r) => r.channel))].sort(),
    [rows],
  );
  const shown = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return rows.filter(
      (r) =>
        !hidden.has(r.channel) &&
        (q === "" ||
          `${r.tag}\n${r.summary}\n${JSON.stringify(r.links)}\n${JSON.stringify(r.context ?? {})}\n${JSON.stringify(r.payload ?? null)}`
            .toLocaleLowerCase()
            .includes(q)) &&
        (relatedTo === null ||
          inspectorLinkIds(r.links).some((id) => relatedTo.has(id))),
    );
  }, [hidden, query, relatedTo, rows]);
  const toggleChannel = (c: string) =>
    setHidden((cur) => {
      const next = new Set(cur);
      if (!next.delete(c)) next.add(c);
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
          {channels.map((c) => (
            <Chip
              key={c}
              label={c}
              selected={!hidden.has(c)}
              onPress={() => toggleChannel(c)}
            />
          ))}
          {relatedTo ? (
            <Chip
              label="Related only ×"
              selected
              onPress={() => setRelatedTo(null)}
            />
          ) : null}
        </Row>
        {shown.length === 0 ? (
          <EmptyState title="No inspector rows" />
        ) : (
          <Stack gap="$none" testID="timeline">
            {shown.map((r) => (
              <TimelineRow
                key={r.id}
                time={formatTime(r.at)}
                channel={r.channel}
                tag={r.tag}
                summary={r.summary}
                tone={channelTone(r.channel)}
                selected={selected?.id === r.id}
                testID="timeline-row"
                onPress={() => setSelected(r)}
              />
            ))}
          </Stack>
        )}
      </Stack>
      <Sheet
        open={selected !== null}
        onOpenChange={(o) => !o && setSelected(null)}
        title={selected?.tag ?? ""}
      >
        {selected ? (
          <Stack gap="$md" testID="timeline-detail">
            <Text>{selected.summary}</Text>
            <Text
              variant="caption"
              color="$colorMuted"
            >{`${selected.channel} · ${new Date(selected.at).toISOString()}`}</Text>
            <Text variant="caption">{describeInspectorRow(selected)}</Text>
            {Object.entries(selected.links).map(([k, v]) => (
              <Text
                key={k}
                mono
                variant="caption"
              >{`${k}: ${Array.isArray(v) ? v.join(", ") : v}`}</Text>
            ))}
            {Object.entries(selected.context ?? {}).map(([k, v]) => (
              <Text
                key={k}
                mono
                variant="caption"
                color="$colorMuted"
              >{`${k}: ${v}`}</Text>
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
                  ).then((ok) =>
                    pushToast(t(ok ? "copiedToClipboard" : "copyFailed")),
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

export function LinkstrInspectorBridge() {
  const { emitting } = useInspectorPrefs();
  const setHandler = useAtomSet(inspectorHandlerAtom);
  useAtomMount(inspectorEventsAtom);
  useEffect(() => {
    if (!emitting && !diagnosticsEnabled()) return;
    setHandler({
      onEvent: (event) => {
        diagLinkstrEvent(event);
        if (!emitting) return;
        try {
          reportInspectorRows([linkstrEventToRow(event, Date.now())]);
        } catch {
          /* dropped */
        }
      },
    });
    return () => setHandler(null);
  }, [emitting, setHandler]);
  return null;
}

function ActivePerfMonitor() {
  const readRoute = useReadCurrentRoute();
  const net = useNetworkReady();
  const netRef = useRef(net);
  const prevNet = useRef<{
    readonly ready: boolean;
    readonly readyCount: number;
  } | null>(null);
  useEffect(() => {
    netRef.current = net;
    const prev = prevNet.current;
    prevNet.current = net;
    if (prev && prev.ready === net.ready && prev.readyCount === net.readyCount)
      return;
    const route = readRoute()?.kind ?? "unknown";
    reportAppLog({
      tag: "perf.networkReady",
      summary: `Network ready -> ${net.ready} (#${net.readyCount}) on ${route}`,
      payload: { ...net, route },
    });
  }, [net, readRoute]);

  useEffect(() => {
    let lastState: string = AppState.currentState ?? "unknown";
    let lastChangeAt = performance.now();
    let rafId: number | null = null;
    let lastFrameAt = performance.now();
    const stop = () => {
      if (rafId !== null && typeof cancelAnimationFrame === "function")
        cancelAnimationFrame(rafId);
      rafId = null;
    };
    const start = () => {
      if (typeof requestAnimationFrame !== "function" || rafId !== null) return;
      lastFrameAt = performance.now();
      const tick = (now: number) => {
        const durationMs = Math.round(now - lastFrameAt);
        lastFrameAt = now;
        if (durationMs >= 100) {
          const route = readRoute()?.kind ?? "unknown";
          reportAppLog({
            tag: "perf.jsStall",
            summary: `JS thread stalled for ${durationMs} ms on ${route}`,
            payload: {
              durationMs,
              route,
              networkReady: netRef.current.ready,
              readyCount: netRef.current.readyCount,
            },
          });
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    };
    if (lastState === "active") start();
    const sub = AppState.addEventListener("change", (next) => {
      const now = performance.now();
      const route = readRoute()?.kind ?? "unknown";
      reportAppLog({
        tag: "perf.appState",
        summary: `App state ${lastState} -> ${next} on ${route}`,
        payload: {
          from: lastState,
          to: next,
          route,
          sinceLastMs: Math.round(now - lastChangeAt),
        },
      });
      lastState = next;
      lastChangeAt = now;
      if (next === "active") start();
      else stop();
    });
    return () => {
      stop();
      sub.remove();
    };
  }, [readRoute]);
  return null;
}

export function AppPerfMonitor() {
  return useInspectorPrefs().emitting ? <ActivePerfMonitor /> : null;
}
