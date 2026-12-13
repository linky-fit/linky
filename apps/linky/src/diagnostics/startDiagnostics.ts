import * as Diag from "@linky-fit/linky-core/diagnostics";
import { readField } from "@linky-fit/linky-core/utils";
import { Platform } from "react-native";
import { diagnosticsKv } from "./diagnosticsKv";
// React Native's clock counts from the device's boot; its startup marks say when the process started.
const processStart = readField(
  readField(performance, "rnStartupTiming"),
  "startTime",
);
const origin = typeof processStart === "number" ? processStart : 0;
Diag.startDiagnostics(
  diagnosticsKv.getItem(Diag.EVOLU_DIAGNOSTICS_STORAGE_KEY) === "true",
  origin,
);
Diag.diag("diagnostics.start", {
  platform: Platform.OS,
  origin,
  timeOrigin: performance.timeOrigin,
});
