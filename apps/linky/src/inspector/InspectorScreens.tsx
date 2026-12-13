import * as Links from "@linky-fit/linkstr-react";
import {
  diagLinkstrEvent,
  diagnosticsEnabled,
} from "@linky-fit/linky-core/diagnostics";
import * as Insp from "@linky-fit/linky-core/inspector";
import {
  useArmedAction,
  usePushToast,
  useTranslation,
} from "@linky-fit/linky-core/react/misc";
import { formatBytes } from "@linky-fit/linky-core/utils";
import * as UI from "@linky-fit/ui";
import * as Clipboard from "expo-clipboard";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import { EvoluDiagnosticsSection } from "../diagnostics/EvoluDiagnosticsSection";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate, useReadCurrentRoute } from "../navigation/navigate";
import { useNetworkReady } from "../shell/shellHooks";
import { appInspector, saveLogFile, useInspectorPrefs } from "./inspector";
const formatAge = (oldestAt: number | null, now: number): string => {
  if (oldestAt === null) return "—";
  const s = Math.max(0, Math.floor((now - oldestAt) / 1_000));
  return s < 60
    ? `${s}s`
    : s < 3600
      ? `${Math.floor(s / 60)}m`
      : `${Math.floor(s / 3600)}h`;
};
const channelTone = (c: string): UI.Tone =>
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
const newestFirst = (rows: ReadonlyArray<Insp.CollectedInspectorRow>) =>
  [...rows].sort((a, b) => b.at - a.at || b.id - a.id);
export function InspectorSettingsScreen() {
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const { push } = useNavigate();
  const { live, logs } = useInspectorPrefs();
  const [stats, setStats] = useState<Insp.PersistentInspectorLogStats | null>(
    null,
  );
  const [busy, setBusy] = useState<"download" | "clear" | null>(null);
  const clearAction = useArmedAction(() => pushToast(t("deleteArmedHint")));
  useEffect(() => {
    if (!logs) return;
    let active = true;
    const set = (n: Insp.PersistentInspectorLogStats) => active && setStats(n);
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
      <UI.Stack gap="$lg">
        <UI.Section>
          <UI.ListRow
            icon="Bug"
            title={t("nostrInspector")}
            testID="inspector-live"
            trailing={
              <UI.Switch
                accessibilityLabel={t("nostrInspector")}
                value={live}
                onValueChange={appInspector.setLiveEnabled}
              />
            }
          />
          <UI.ListRow
            icon="Eye"
            title={t("openNostrInspector")}
            testID="open-advancedInspectorTimeline"
            onPress={() => push({ kind: "advancedInspectorTimeline" })}
          />
        </UI.Section>
        <UI.Section>
          <UI.ListRow
            icon="FileText"
            title={t("nostrInspectorLogs")}
            description={logs ? statsLabel : undefined}
            testID="inspector-logs"
            trailing={
              <UI.Switch
                accessibilityLabel={t("nostrInspectorLogs")}
                value={logs}
                onValueChange={appInspector.setLogsEnabled}
              />
            }
          />
          <UI.ListRow
            icon="Download"
            title={t("downloadNostrInspectorLogs")}
            testID="inspector-download"
            trailing={busy === "download" ? <UI.Spinner /> : null}
            disabled={disabled}
            onPress={() =>
              void run(
                "download",
                async () => {
                  await saveLogFile({
                    name: "inspector-logs",
                    extension: "ndjson",
                    type: "application/x-ndjson",
                    text: Insp.serializeInspectorLogsNdjson([
                      ...(await appInspector.log.rows()),
                    ]),
                    title: t("nostrInspectorLogs"),
                  });
                },
                "nostrInspectorLogsDownloaded",
              )
            }
          />
          <UI.ListRow
            icon="Trash2"
            title={t("clearNostrInspectorLogs")}
            testID="inspector-clear"
            destructive={clearAction.armed}
            trailing={busy === "clear" ? <UI.Spinner /> : null}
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
        </UI.Section>
        <EvoluDiagnosticsSection />
        {Platform.OS === "web" ? (
          <UI.Section>
            <UI.ListRow
              icon="FlaskConical"
              title={t("pushDebug")}
              testID="inspector-push-debug"
              onPress={() => push({ kind: "advancedPushDebug" })}
            />
          </UI.Section>
        ) : null}
      </UI.Stack>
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
  const [selected, setSelected] = useState<Insp.CollectedInspectorRow | null>(
    null,
  );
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
          Insp.inspectorLinkIds(r.links).some((id) => relatedTo.has(id))),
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
        <UI.Button
          size="sm"
          variant={clearAction.armed ? "danger" : "ghost"}
          testID="timeline-clear"
          onPress={() => clearAction.confirm(appInspector.store.clear)}
        >
          {t("clearNostrInspectorLogs")}
        </UI.Button>
      }
    >
      <UI.Stack gap="$md">
        {live ? null : (
          <UI.Text color="$colorMuted" testID="timeline-off">
            The live inspector is off; it records nothing.
          </UI.Text>
        )}
        <UI.TextField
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
        <UI.Row flexWrap="wrap" gap="$sm">
          {channels.map((c) => (
            <UI.Chip
              key={c}
              label={c}
              selected={!hidden.has(c)}
              onPress={() => toggleChannel(c)}
            />
          ))}
          {relatedTo ? (
            <UI.Chip
              label="Related only ×"
              selected
              onPress={() => setRelatedTo(null)}
            />
          ) : null}
        </UI.Row>
        {shown.length === 0 ? (
          <UI.EmptyState title="No inspector rows" />
        ) : (
          <UI.Stack gap="$none" testID="timeline">
            {shown.map((r) => (
              <UI.TimelineRow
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
          </UI.Stack>
        )}
      </UI.Stack>
      <UI.Sheet
        open={selected !== null}
        onOpenChange={(o) => !o && setSelected(null)}
        title={selected?.tag ?? ""}
      >
        {selected ? (
          <UI.Stack gap="$md" testID="timeline-detail">
            <UI.Text>{selected.summary}</UI.Text>
            <UI.Text
              variant="caption"
              color="$colorMuted"
            >{`${selected.channel} · ${new Date(selected.at).toISOString()}`}</UI.Text>
            <UI.Text variant="caption">
              {Insp.describeInspectorRow(selected)}
            </UI.Text>
            {Object.entries(selected.links).map(([k, v]) => (
              <UI.Text
                key={k}
                mono
                variant="caption"
              >{`${k}: ${Array.isArray(v) ? v.join(", ") : v}`}</UI.Text>
            ))}
            {Object.entries(selected.context ?? {}).map(([k, v]) => (
              <UI.Text
                key={k}
                mono
                variant="caption"
                color="$colorMuted"
              >{`${k}: ${v}`}</UI.Text>
            ))}
            <UI.CodeBlock testID="inspector-payload">
              {JSON.stringify(selected.payload ?? null, null, 2)}
            </UI.CodeBlock>
            <UI.Row gap="$sm" flexWrap="wrap">
              <UI.Button
                variant="secondary"
                size="sm"
                disabled={Insp.inspectorLinkIds(selected.links).length === 0}
                onPress={() => {
                  setRelatedTo(new Set(Insp.inspectorLinkIds(selected.links)));
                  setSelected(null);
                }}
              >
                Show related
              </UI.Button>
              <UI.Button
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
              </UI.Button>
            </UI.Row>
          </UI.Stack>
        ) : null}
      </UI.Sheet>
    </AppScreen>
  );
}
export function LinkstrInspectorBridge() {
  const { emitting } = useInspectorPrefs();
  const setHandler = Links.useAtomSet(Links.inspectorHandlerAtom);
  Links.useAtomMount(Links.inspectorEventsAtom);
  useEffect(() => {
    if (!emitting && !diagnosticsEnabled()) return;
    setHandler({
      onEvent: (event) => {
        diagLinkstrEvent(event);
        if (!emitting) return;
        try {
          Insp.reportInspectorRows([Insp.linkstrEventToRow(event, Date.now())]);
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
    Insp.reportAppLog({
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
          Insp.reportAppLog({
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
      Insp.reportAppLog({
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
