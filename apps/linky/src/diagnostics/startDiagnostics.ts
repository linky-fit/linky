import {
  diag,
  EVOLU_DIAGNOSTICS_STORAGE_KEY,
  startDiagnostics,
} from "@linky-fit/linky-core/diagnostics/diagnosticsLog";
import { readField } from "@linky-fit/linky-core/utils/unknown";
import { Platform } from "react-native";
import { diagnosticsKv } from "./diagnosticsKv";

// React Native's clock counts from the device's boot; its startup marks say when the process started.
const processStart = readField(
  readField(performance, "rnStartupTiming"),
  "startTime",
);
const origin = typeof processStart === "number" ? processStart : 0;

startDiagnostics(
  diagnosticsKv.getItem(EVOLU_DIAGNOSTICS_STORAGE_KEY) === "true",
  origin,
);
diag("diagnostics.start", {
  platform: Platform.OS,
  origin,
  timeOrigin: performance.timeOrigin,
});
