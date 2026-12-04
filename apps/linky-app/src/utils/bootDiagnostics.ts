import { makeBootDiagnostics } from "@linky-fit/linky/platform/bootDiagnostics.web";

export const {
  collectBootDiagnostics,
  downloadBootDiagnostics,
  formatBootError,
  getBootDiagnosticSnapshot,
  recordBootError,
  recordBootStage,
} = makeBootDiagnostics({
  commit: __APP_COMMIT_SHA__,
  version: __APP_VERSION__,
});
