import { Platform } from "react-native";
import { inspectorLogStorage } from "../platform/inspectorLogs";
import { makeDevCollector } from "./devCollector";
import { makeAppInspector } from "./inspector";

/** The one inspector of this JS context, installed as the inspector sink before anything reports; a web development build also feeds the dev server's collector. */
export const appInspector = makeAppInspector(
  inspectorLogStorage,
  __DEV__ && Platform.OS === "web" ? makeDevCollector() : null,
);
