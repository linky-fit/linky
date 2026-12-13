import type { SyncState } from "@evolu/common/local-first";
import type { LinkyStore } from "@linky-fit/linksync";
import type { LinkyEvolu } from "@linky-fit/linksync/evolu";
import * as Diag from "@linky-fit/linky-core/diagnostics";
import type { KeyValuePort } from "@linky-fit/linky-core/platform";
import { getUnknownErrorMessage, readField } from "@linky-fit/linky-core/utils";
import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import { saveLogFile } from "../inspector/inspector";
import { appCommit } from "../platform/buildInfo";
import { appConfig } from "../platform/config";
const pick = (source: unknown, fields: ReadonlyArray<string>) =>
  Object.fromEntries(fields.map((field) => [field, readField(source, field)]));
/** What the platform says about its own start: React Native's startup marks, or the page's navigation timing without its URL. */
const startupTiming = (): unknown => {
  try {
    const native = readField(performance, "rnStartupTiming");
    if (native !== undefined)
      return pick(native, [
        "startTime",
        "initializeRuntimeStart",
        "executeJavaScriptBundleEntryPointStart",
        "endTime",
      ]);
    const navigation = performance.getEntriesByType("navigation")[0];
    return navigation === undefined
      ? null
      : pick(navigation, [
          "type",
          "fetchStart",
          "responseStart",
          "responseEnd",
          "domInteractive",
          "domContentLoadedEventEnd",
          "loadEventEnd",
          "duration",
        ]);
  } catch {
    return null;
  }
};
/** Saves the diagnostics log and a redacted dump of the local database as one JSON file, the way the inspector log is saved. */
export const exportEvoluDiagnostics = async ({
  evolu,
  store,
  syncState,
  relayUrls,
  kv,
  title,
}: {
  readonly kv: KeyValuePort;
  readonly evolu: LinkyEvolu;
  readonly store: LinkyStore;
  readonly syncState: SyncState | null;
  readonly relayUrls: ReadonlyArray<string>;
  readonly title: string;
}): Promise<void> => {
  const startedAt = performance.now();
  const subscribedQueries = await Diag.measureSubscribedQueries();
  const measuredAt = performance.now();
  const dump = await Diag.dumpEvoluDatabase({
    evolu,
    store,
    syncState,
    relayUrls,
    kv,
  }).then(
    (value) => ({ value, error: null }),
    (error: unknown) => ({
      value: null,
      error: getUnknownErrorMessage(error, "dump failed"),
    }),
  );
  const { entries, dropped } = Diag.diagnosticsEntries();
  const exportedAt = new Date().toISOString();
  const text = JSON.stringify({
    format: "linky-evolu-diagnostics/1",
    meta: {
      platform: Platform.OS,
      version: appConfig.appVersion,
      commit: appCommit,
      exportedAt,
      recording: Diag.diagnosticsEnabled(),
      timeOrigin: performance.timeOrigin,
      startup: startupTiming(),
      measureMs: Math.round(measuredAt - startedAt),
      dumpMs: Math.round(performance.now() - measuredAt),
      dumpError: dump.error,
      droppedEntries: dropped,
    },
    summary: {
      queries: Diag.evoluQueryStats(),
      syncTraffic: Diag.evoluSyncTraffic(entries),
      subscribedQueries,
      bootQueue: Diag.bootQueueSummary(entries),
      gates: Diag.gatesShown(entries),
    },
    log: entries,
    dump: dump.value,
  });
  await saveLogFile({
    name: "evolu-diagnostics",
    extension: "json",
    type: "application/json",
    text,
    title,
  });
};
/** Logs `fields` each time they change, so the log shows when a screen stopped loading and what it held. */
export const useDiagnosticsState = (
  ev: string,
  fields: Readonly<Record<string, string | number | boolean | null>>,
): void => {
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!Diag.diagnosticsEnabled()) return;
    const key = JSON.stringify(fields);
    if (key === last.current) return;
    last.current = key;
    Diag.diag(ev, fields);
  });
};
