import { createEvoluDeps, createRun } from "@evolu/react-native";
import { evoluDiagnosticsConsole } from "@linky-fit/linky-core/diagnostics/evoluDiagnostics";
import type { EvoluRun } from "@linky-fit/linksync/evolu";

export const createEvoluRun = (): EvoluRun => {
  const evoluConsole = evoluDiagnosticsConsole();
  return createRun(
    createEvoluDeps(evoluConsole ? { console: evoluConsole } : {}),
  );
};
