import type { SyncState } from "@evolu/common/local-first";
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
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { dumpEvoluDatabase } from "@linky-fit/linky-core/diagnostics/evoluDump";
import {
  getUnknownErrorMessage,
  readField,
} from "@linky-fit/linky-core/utils/unknown";
import type { LinkyStore } from "@linky-fit/linksync";
import type { LinkyEvolu } from "@linky-fit/linksync/evolu";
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
  const subscribedQueries = await measureSubscribedQueries();
  const measuredAt = performance.now();
  const dump = await dumpEvoluDatabase({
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
  const { entries, dropped } = diagnosticsEntries();
  const exportedAt = new Date().toISOString();
  const text = JSON.stringify({
    format: "linky-evolu-diagnostics/1",
    meta: {
      platform: Platform.OS,
      version: appConfig.appVersion,
      commit: appCommit,
      exportedAt,
      recording: diagnosticsEnabled(),
      timeOrigin: performance.timeOrigin,
      startup: startupTiming(),
      measureMs: Math.round(measuredAt - startedAt),
      dumpMs: Math.round(performance.now() - measuredAt),
      dumpError: dump.error,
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
