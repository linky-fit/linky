import {
  diagnosticsEntries,
  diagnosticsEnabled,
} from "@linky-fit/linky-core/diagnostics/diagnosticsLog";
import {
  bootQueueSummary,
  evoluQueryStats,
  evoluSyncTraffic,
  gatesShown,
  measureSubscribedQueries,
} from "@linky-fit/linky-core/diagnostics/evoluDiagnostics";
import { readField } from "@linky-fit/linky-core/utils/unknown";
import { Platform } from "react-native";
import { appCommit } from "../platform/buildInfo";
import { appConfig } from "../platform/config";
import { saveLogFile } from "../inspector/saveLogFile";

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

/** Saves the diagnostics log and its summaries as one JSON file, the way the inspector log is saved. */
export const exportEvoluDiagnostics = async (title: string): Promise<void> => {
  const startedAt = performance.now();
  const subscribedQueries = await measureSubscribedQueries();
  const { entries, dropped } = diagnosticsEntries();
  const text = JSON.stringify({
    format: "linky-evolu-diagnostics/1",
    meta: {
      platform: Platform.OS,
      version: appConfig.appVersion,
      commit: appCommit,
      exportedAt: new Date().toISOString(),
      recording: diagnosticsEnabled(),
      timeOrigin: performance.timeOrigin,
      startup: startupTiming(),
      measureMs: Math.round(performance.now() - startedAt),
      droppedEntries: dropped,
    },
    summary: {
      queries: evoluQueryStats(),
      syncTraffic: evoluSyncTraffic(entries),
      subscribedQueries,
      bootQueue: bootQueueSummary(entries),
      gates: gatesShown(entries),
    },
    log: entries,
  });
  await saveLogFile({
    name: "evolu-diagnostics",
    extension: "json",
    type: "application/json",
    text,
    title,
  });
};
