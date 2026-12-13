import { useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { inspectorLogStorage } from "../platform/inspectorLogs";
import { makeAppInspector, makeDevCollector } from "./inspector";

export const appInspector = makeAppInspector(
  inspectorLogStorage,
  __DEV__ && Platform.OS === "web" ? makeDevCollector() : null,
);

export const useInspectorPrefs = () => ({
  live: useSyncExternalStore(appInspector.subscribe, appInspector.liveEnabled),
  logs: useSyncExternalStore(appInspector.subscribe, appInspector.logsEnabled),
  emitting: useSyncExternalStore(
    appInspector.subscribe,
    appInspector.sink.enabled,
  ),
});
