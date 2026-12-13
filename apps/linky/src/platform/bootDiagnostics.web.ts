import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import {
  collectBootEnvironment,
  downloadDiagnosticJson,
  readDiagnosticAttempt,
  redactDiagnosticText,
  stringifyDiagnosticValue,
} from "./bootDiagnosticRedaction";
import { safeSessionStorageSet } from "./browserStorage.web";

const CUR = "linky.boot.diagnostics.current.v1";
const PREV = "linky.boot.diagnostics.previous.v1";

const timed = async <T>(op: () => Promise<T>, fb: T): Promise<T> => {
  let t: ReturnType<typeof globalThis.setTimeout> | null = null;
  try {
    return await Promise.race([
      op(),
      new Promise<T>((r) => (t = globalThis.setTimeout(() => r(fb), 1_000))),
    ]);
  } catch {
    return fb;
  } finally {
    if (t !== null) globalThis.clearTimeout(t);
  }
};

export const makeBootDiagnostics = (app: {
  commit: string;
  version: string;
}) => {
  const startedAtMs = Date.now();
  const events: Array<{
    at: string;
    elapsedMs: number;
    error: ReturnType<typeof ser> | null;
    kind: "error" | "stage";
    stage: string;
  }> = [];
  const snapshot = {
    app,
    currentStage: "module-init",
    events,
    startedAt: new Date(startedAtMs).toISOString(),
  };

  const ser = (error: unknown, source: string, stack: string | null) => ({
    componentStack: stack === null ? null : redactDiagnosticText(stack),
    message: redactDiagnosticText(
      getUnknownErrorMessage(error, "Unknown boot error"),
    ),
    name:
      error instanceof Error || error instanceof DOMException
        ? redactDiagnosticText(error.name)
        : null,
    source: redactDiagnosticText(source),
    stack:
      error instanceof Error && error.stack
        ? redactDiagnosticText(error.stack)
        : null,
  });

  const push = (
    kind: "stage" | "error",
    error: ReturnType<typeof ser> | null,
  ) => {
    events.push({
      at: new Date().toISOString(),
      elapsedMs: Math.max(0, Date.now() - startedAtMs),
      error,
      kind,
      stage: snapshot.currentStage,
    });
    if (events.length > 40) events.shift();
    safeSessionStorageSet(CUR, stringifyDiagnosticValue(snapshot));
  };

  const recordBootStage = (stage: string) => {
    snapshot.currentStage = redactDiagnosticText(stage);
    push("stage", null);
  };
  const recordBootError = (
    error: unknown,
    source: string,
    stack: string | null = null,
  ) => push("error", ser(error, source, stack));

  const collectBootDiagnostics = async () => {
    const [est, persisted, cacheNames, regs] = await Promise.all([
      navigator.storage?.estimate
        ? timed<StorageEstimate>(() => navigator.storage.estimate(), {})
        : Promise.resolve<StorageEstimate>({}),
      navigator.storage?.persisted
        ? timed(() => navigator.storage.persisted(), null)
        : null,
      typeof caches !== "undefined" ? timed(() => caches.keys(), null) : null,
      "serviceWorker" in navigator
        ? timed(() => navigator.serviceWorker.getRegistrations(), null)
        : null,
    ]);
    return {
      collectedAt: new Date().toISOString(),
      currentAttempt: snapshot,
      environment: collectBootEnvironment(),
      previousAttempt: readDiagnosticAttempt(PREV),
      storage: {
        cacheNames: cacheNames?.map(redactDiagnosticText) ?? null,
        persisted,
        quotaBytes: est.quota ?? null,
        serviceWorkers:
          regs?.map((r) => ({
            active: r.active?.state ?? null,
            installing: r.installing?.state ?? null,
            scope: redactDiagnosticText(r.scope),
            waiting: r.waiting?.state ?? null,
          })) ?? null,
        usageBytes: est.usage ?? null,
      },
    };
  };

  readDiagnosticAttempt(PREV);
  recordBootStage("module-loaded");
  return {
    recordBootStage,
    recordBootError,
    formatBootError: (error: unknown) => {
      const s = ser(error, "display", null);
      return [s.message, s.stack].filter(Boolean).join("\n\n");
    },
    getBootDiagnosticSnapshot: () => snapshot,
    collectBootDiagnostics,
    downloadBootDiagnostics: async () =>
      downloadDiagnosticJson(await collectBootDiagnostics()),
  };
};
