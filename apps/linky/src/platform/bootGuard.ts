import {
  diag,
  msSince,
} from "@linky-fit/linky-core/diagnostics/diagnosticsLog";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { EVOLU_WIPE_PENDING_STORAGE_KEY } from "@linky-fit/linky-core/lib/evoluWipe";
import { openSessionEvolu } from "@linky-fit/linky-core/state/session/evolu";
import type { EvoluError } from "@linky-fit/linky-core/state/session/evoluSettings";
import {
  sessionAtom,
  sessionSecrets,
} from "@linky-fit/linky-core/state/session/session";
import {
  getUnknownErrorMessage,
  isRecord,
} from "@linky-fit/linky-core/utils/unknown";
import {
  awaitDatabaseReady,
  generateDbNameFromMnemonic,
} from "@linky-fit/linksync/evolu";
import type { AtomRegistry } from "effect/reactivity";
import { setBootStatus } from "../bootStatus";
import type { WipeRun } from "../evoluWipe";
import {
  isBenignFetchAbortError,
  isClipboardReadPermissionError,
} from "./benignErrors.web";
import { makeBootDiagnostics } from "./bootDiagnostics.web";
import {
  createEvoluRun,
  registerEvoluWorkerProbe,
} from "./browserEvoluRun.web";
import { appCommit } from "./buildInfo";
import { appConfig } from "./config";
import {
  enableInMemoryEvoluStorageForSession,
  hasEvolu7Database,
  prepareEvoluWebStorage,
  shouldUseInMemoryEvoluStorage,
} from "./evoluWebStorage.web";
import { WALLET_WORK_LOCK_NAME } from "./pwaUpdate.web";

const OTHER_TAB = new Set(["DatabaseHeldError", "OtherBuildRunningError"]);
const EVOLU_ERRS = new Set([...OTHER_TAB, "UnsupportedDbVersionError"]);
const isEvoluErr = (v: unknown): v is EvoluError =>
  isRecord(v) && typeof v.type === "string" && EVOLU_ERRS.has(v.type);
const evoluBootError = (error: unknown): EvoluError | null => {
  for (let cur: unknown = error; isRecord(cur); cur = cur.cause ?? cur.error)
    if (isEvoluErr(cur)) return cur;
  return null;
};

const installIosViewportHeal = () => {
  const nav: Navigator & { standalone?: boolean } = navigator;
  if (nav.standalone !== true) return;
  const pq = window.matchMedia("(orientation: portrait)");
  const focused = () => {
    const a = document.activeElement;
    return (
      a instanceof HTMLElement &&
      (a.isContentEditable || a.tagName === "INPUT" || a.tagName === "TEXTAREA")
    );
  };
  const maxH = [0, 0];
  const record = () => {
    if (focused()) return;
    const o = pq.matches ? 0 : 1;
    const cap =
      o === 0
        ? Math.max(screen.width, screen.height)
        : Math.min(screen.width, screen.height);
    maxH[o] = Math.max(maxH[o] ?? 0, Math.min(innerHeight, cap));
  };
  record();
  window.addEventListener("resize", record);
  document.addEventListener("focusout", () =>
    window.setTimeout(() => {
      if (focused()) return;
      record();
      const root = document.getElementById("root");
      if (!root || (maxH[pq.matches ? 0 : 1] ?? 0) - innerHeight <= 4) return;
      const prev = root.style.display;
      root.style.display = "none";
      void root.offsetHeight;
      root.style.display = prev;
    }, 150),
  );
};

const diagnostics = makeBootDiagnostics({
  commit: appCommit,
  version: appConfig.appVersion,
});
export const {
  downloadBootDiagnostics,
  formatBootError,
  getBootDiagnosticSnapshot,
  recordBootStage,
} = diagnostics;

let mounted = false;
let stuckTimer = 0;
const fire = (n: string) => window.dispatchEvent(new Event(n));
const arm = () => {
  window.clearTimeout(stuckTimer);
  stuckTimer = window.setTimeout(
    () =>
      failBoot(
        new Error(
          `Boot stuck after 15s at stage: ${getBootDiagnosticSnapshot().currentStage}`,
        ),
        "boot-watchdog",
      ),
    15_000,
  );
};
const pause = () => (
  window.clearTimeout(stuckTimer),
  fire("linky-boot-paused")
);
const resume = () => (arm(), fire("linky-boot-resumed"));

export const failBoot = (error: unknown, source: string): void => {
  window.clearTimeout(stuckTimer);
  if (mounted) return;
  diagnostics.recordBootError(error, source);
  fire("linky-boot-failed");
  const e = evoluBootError(error);
  setBootStatus(
    e && OTHER_TAB.has(e.type)
      ? { _tag: "OtherTab" }
      : { _tag: "Failed", error },
  );
};

export const failBootstrap = (error: unknown): void => {
  if (evoluBootError(error)) return failBoot(error, "evolu");
  const message = `[stage: ${getBootDiagnosticSnapshot().currentStage}] ${getUnknownErrorMessage(error, "unknown")}`;
  failBoot(
    error instanceof Error
      ? Object.assign(error, { message })
      : new Error(message),
    "bootstrap-catch",
  );
};

export const beginBoot = (): void => {
  recordBootStage("init");
  arm();
  installIosViewportHeal();
};

export const signalAppMounted = (): void => {
  if (mounted) return;
  recordBootStage("mounted");
  mounted = true;
  window.clearTimeout(stuckTimer);
  fire("linky-app-mounted");
};

export const reportRenderError = (
  error: unknown,
  stack: string | null,
): void => {
  window.clearTimeout(stuckTimer);
  diagnostics.recordBootError(error, "react-error-boundary", stack);
  fire("linky-boot-failed");
};

export const prepareBootStorage = async (): Promise<boolean> => {
  let prompted = false;
  await prepareEvoluWebStorage({
    requestInMemoryConsent: (issue) => {
      prompted = true;
      pause();
      reportAppLog({
        tag: "boot.storageIssue",
        summary: `Device storage is ${issue}; asking whether to continue in a temporary session`,
        payload: { issue },
      });
      return new Promise((resolve) =>
        setBootStatus({
          _tag: "StorageIssue",
          issue,
          continueTemporarily: () => resolve(),
        }),
      );
    },
  });
  if (prompted) {
    setBootStatus({ _tag: "Booting" });
    resume();
  }
  const mem = shouldUseInMemoryEvoluStorage();
  if (mem)
    reportAppLog({
      tag: "boot.temporarySession",
      summary:
        "Running a temporary session: this page load saves nothing on the device",
      payload: {},
    });
  return mem;
};

export const continueInTemporarySession = (): void => {
  enableInMemoryEvoluStorageForSession();
  window.location.reload();
};
export const clearCacheAndReload = (): void =>
  void fire("linky-clear-cache-and-reload");

export const openBootEvolu = async (
  registry: AtomRegistry.AtomRegistry,
  memoryOnly: boolean,
): Promise<void> => {
  const run = createEvoluRun();
  let otherTab = false;
  const watch = () => {
    if (mounted) return;
    const err = run.deps.evoluError.get();
    if (err) {
      pause();
      if (OTHER_TAB.has(err.type)) otherTab = true;
      failBoot(err, "evolu");
    } else if (otherTab) window.location.reload();
  };
  run.deps.evoluError.subscribe(watch);
  watch();
  const mnemonic =
    sessionSecrets(registry.get(sessionAtom))?.appMnemonic ?? null;
  const moving =
    !memoryOnly &&
    (await hasEvolu7Database(generateDbNameFromMnemonic(mnemonic)));
  if (moving) {
    pause();
    reportAppLog({
      tag: "boot.evolu7Moving",
      summary: "Moving the Evolu 7 database into the new storage",
      payload: {},
    });
    setBootStatus({ _tag: "MovingData" });
  }
  diag("evolu.evolu7Check", { moving });
  const { evolu } = await openSessionEvolu(registry, run, { memoryOnly });
  registerEvoluWorkerProbe(run, evolu);
  const readyAt = performance.now();
  await awaitDatabaseReady(evolu, run.deps.evoluError);
  diag("evolu.databaseReady", { ms: msSince(readyAt) });
  if (moving) {
    reportAppLog({
      tag: "boot.evolu7Moved",
      summary: "Moved the Evolu 7 database into the new storage",
      payload: {},
    });
    setBootStatus({ _tag: "Booting" });
    resume();
  }
};

const WIPE_STEP = {
  open: [15_000, "Timed out opening local database for wipe"],
  delete: [90_000, "Timed out wiping local database"],
} as const;
const otherTabsError = () =>
  new Error("Close other Linky tabs to finish wiping local storage", {
    cause: { type: "DatabaseHeldError" },
  });
const isWorkerLoadFail = (e: EvoluError) =>
  e.type === "UnknownError" &&
  isRecord(e.error) &&
  (e.error.message === "The SharedWorker failed to load." ||
    (typeof e.error.filename === "string" &&
      typeof e.error.lineno === "number"));

const boundedWipe = async <T>(
  wipe: (startRun: () => WipeRun) => Promise<T>,
  hidden: AbortSignal,
) => {
  const runs: Array<ReturnType<typeof createEvoluRun>> = [];
  let failNow: (e: Error) => void = () => {};
  const failed = new Promise<never>((_r, rej) => (failNow = rej));
  failed.catch(() => {});
  const onHidden = () => failNow(new Error("Page entered back-forward cache"));
  if (hidden.aborted) onHidden();
  hidden.addEventListener("abort", onHidden);
  const startRun = (): WipeRun => {
    let opening = true;
    const run = createEvoluRun({
      onSharedWorkerUnsupported: () => failNow(otherTabsError()),
    });
    runs.push(run);
    const watch = () => {
      const err = run.deps.evoluError.get();
      if (
        err &&
        (opening ||
          err.type === "OtherBuildRunningError" ||
          isWorkerLoadFail(err))
      )
        failNow(new Error("Could not wipe local database", { cause: err }));
    };
    run.deps.evoluError.subscribe(watch);
    watch();
    return {
      run,
      bound: async (work, step) => {
        opening = step === "open";
        watch();
        const [ms, msg] = WIPE_STEP[step];
        let t = 0;
        try {
          return await Promise.race([
            work,
            failed,
            new Promise<never>(
              (_r, rej) =>
                (t = window.setTimeout(() => rej(new Error(msg)), ms)),
            ),
          ]);
        } finally {
          window.clearTimeout(t);
        }
      },
    };
  };
  try {
    return await wipe(startRun);
  } finally {
    hidden.removeEventListener("abort", onHidden);
    await Promise.all(runs.map((r) => r[Symbol.asyncDispose]()));
  }
};

const withExclusiveWalletLock = async <T>(
  task: () => Promise<T>,
  onTimeout: () => Error,
  stop?: AbortSignal,
  outerLock?: string,
): Promise<T> => {
  pause();
  let granted = false;
  const runLock = () => {
    const waiting = new AbortController();
    const abort = () => waiting.abort();
    const t = window.setTimeout(abort, 30_000);
    stop?.addEventListener("abort", abort);
    return navigator.locks
      .request(
        WALLET_WORK_LOCK_NAME,
        { mode: "exclusive", signal: waiting.signal },
        () => {
          window.clearTimeout(t);
          granted = true;
          return task();
        },
      )
      .finally(
        () => (
          window.clearTimeout(t),
          stop?.removeEventListener("abort", abort)
        ),
      );
  };
  try {
    if (typeof navigator.locks?.request !== "function") return await task();
    return await (outerLock
      ? navigator.locks.request(
          outerLock,
          stop ? { signal: stop } : {},
          runLock,
        )
      : runLock());
  } catch (e) {
    if (stop?.aborted) return new Promise<never>(() => {});
    if (!granted && e instanceof DOMException) throw onTimeout();
    throw e;
  } finally {
    resume();
  }
};

export const holdWalletWorkForSignOut = (
  wipe: () => Promise<void>,
): Promise<void> =>
  withExclusiveWalletLock(
    wipe,
    () =>
      new Error(
        "A payment in another Linky tab is still running. Let it finish or close that tab. Then reload to finish logging out.",
      ),
  );

export const holdWalletWorkForWipe = async <T>(
  wipe: (startRun: () => WipeRun) => Promise<T>,
): Promise<T> => {
  const hidden = new AbortController();
  const onHide = (e: PageTransitionEvent) => {
    if (!e.persisted) return;
    hidden.abort();
    window.addEventListener(
      "pageshow",
      (s) => s.persisted && window.location.reload(),
      { once: true },
    );
  };
  window.addEventListener("pagehide", onHide);
  try {
    return await withExclusiveWalletLock(
      () => boundedWipe(wipe, hidden.signal),
      otherTabsError,
      hidden.signal,
      "linky.evoluWipe",
    );
  } finally {
    window.removeEventListener("pagehide", onHide);
  }
};

export const reloadWhenAnotherTabWipes = (reload: () => void): void =>
  window.addEventListener(
    "storage",
    (e) => e.key === EVOLU_WIPE_PENDING_STORAGE_KEY && e.newValue && reload(),
  );

const onErr = (e: Event, reason: unknown, src: string) => {
  if (isClipboardReadPermissionError(reason) || isBenignFetchAbortError(reason))
    return e.preventDefault();
  if (!mounted) failBoot(reason, src);
};
window.addEventListener("unhandledrejection", (e) =>
  onErr(e, e.reason, "unhandled-rejection"),
);
window.addEventListener("error", (e) =>
  onErr(e, e.error ?? e.message, "window-error"),
);
