import "./src/installPolyfills";
// Right after the polyfills, so the Evolu diagnostics log covers the whole start.
import "./src/diagnostics/startDiagnostics";
import "./src/installGlobals";
import "./src/platform/bootGuard";
import "./src/push/startWorker";
import "./src/links/readStartLinks";
import "./src/e2e/hooks";
import "expo-router/entry";
