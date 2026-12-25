import {
  diag,
  msSince,
} from "@linky-fit/linky-core/diagnostics/diagnosticsLog";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { EVOLU_WIPE_PENDING_STORAGE_KEY } from "@linky-fit/linky-core/lib/evoluWipe";
import { openSessionEvolu } from "@linky-fit/linky-core/state/session/evolu";
import {
  sessionAtom,
  sessionSecrets,
} from "@linky-fit/linky-core/state/session/session";
import type { EvoluError } from "@linky-fit/linky-core/state/session/evoluSettings";
import {
  getUnknownErrorMessage,
  isRecord,
} from "@linky-fit/linky-core/utils/unknown";
import {
  awaitDatabaseReady,
  type EvoluRun,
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
import { evoluBootError, OTHER_TAB_ERRORS } from "./evoluBootError.web";
import {
  enableInMemoryEvoluStorageForSession,
  hasEvolu7Database,
  prepareEvoluWebStorage,
  shouldUseInMemoryEvoluStorage,
} from "./evoluWebStorage.web";
import { installIosViewportHeal } from "./iosViewportHeal.web";
import { WALLET_WORK_LOCK_NAME } from "./pwaUpdate.web";
import { isDownloadingFirstCopy } from "./serviceWorker.web";

/*
 * The web boot's guards, the Vite app's: boot stages and errors go to the
 * redacted diagnostics, a boot stuck for 15 s shows its error (up to 120 s
 * while the browser downloads its first copy of the app), and the HTML shell's
 * watchdog (scripts/buildBootShell.ts) hears when the app mounts, fails or
 * waits on the user.
 */

const STUCK_BOOT_MS = 15_000;
const FIRST_DOWNLOAD_LIMIT_MS = 120_000;
const WIPE_WALLET_LOCK_TIMEOUT_MS = 30_000;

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

let begun = false;
let mounted = false;
let stuckTimer = 0;

const armStuckTimer = (): void => {
  window.clearTimeout(stuckTimer);
  stuckTimer = window.setTimeout(() => {
    if (
      isDownloadingFirstCopy() &&
      performance.now() < FIRST_DOWNLOAD_LIMIT_MS
    ) {
      reportAppLog({
        tag: "boot.stillDownloading",
        summary: "Boot goes on waiting: the app still downloads",
        payload: { stage: getBootDiagnosticSnapshot().currentStage },
      });
      resumeBoot();
      return;
    }
    failBoot(
      new Error(
        `Boot stuck after 15s at stage: ${getBootDiagnosticSnapshot().currentStage}`,
      ),
      "boot-watchdog",
    );
  }, STUCK_BOOT_MS);
};

/** Shows the boot's error, or the other-tab notice for a database another tab holds. */
export const failBoot = (error: unknown, source: string): void => {
  window.clearTimeout(stuckTimer);
  if (mounted) return;
  diagnostics.recordBootError(error, source);
  // Before the root layout loads, nothing can show the error, so the shell's watchdog stays on to start the page over.
  if (begun) window.dispatchEvent(new Event("linky-boot-failed"));
  const evoluError = evoluBootError(error);
  setBootStatus(
    evoluError !== null && OTHER_TAB_ERRORS.has(evoluError.type)
      ? { _tag: "OtherTab" }
      : { _tag: "Failed", error },
  );
};

/** Fails the boot with the error `boot()` rejected with, naming the stage it reached. */
export const failBootstrap = (error: unknown): void => {
  if (evoluBootError(error) !== null) {
    failBoot(error, "evolu");
    return;
  }
  const message = `[stage: ${getBootDiagnosticSnapshot().currentStage}] ${getUnknownErrorMessage(error, "unknown")}`;
  failBoot(
    error instanceof Error
      ? Object.assign(error, { message })
      : new Error(message),
    "bootstrap-catch",
  );
};

export const beginBoot = (): void => {
  begun = true;
  recordBootStage("init");
  // The shell's watchdog has run since the page's HTML arrived and would clear and restart a slow first download before this guard decides.
  if (isDownloadingFirstCopy()) resumeBoot();
  else armStuckTimer();
  installIosViewportHeal();
};

/** Boot waits on the user or on moving data; neither watchdog may replace the screen meanwhile. */
const pauseBoot = (): void => {
  window.clearTimeout(stuckTimer);
  window.dispatchEvent(new Event("linky-boot-paused"));
};

const resumeBoot = (): void => {
  armStuckTimer();
  window.dispatchEvent(new Event("linky-boot-resumed"));
};

/** The app's first commit: the shell's watchdog stands down and errors no longer fail the boot. */
export const signalAppMounted = (): void => {
  if (mounted) return;
  recordBootStage("mounted");
  mounted = true;
  window.clearTimeout(stuckTimer);
  window.dispatchEvent(new Event("linky-app-mounted"));
};

/** A render the app's error boundary caught: it goes to the diagnostics, and the watchdogs stand down for the crash screen. */
export const reportRenderError = (
  error: unknown,
  componentStack: string | null,
): void => {
  window.clearTimeout(stuckTimer);
  diagnostics.recordBootError(error, "react-error-boundary", componentStack);
  window.dispatchEvent(new Event("linky-boot-failed"));
};

/**
 * Probes the browser's device storage and, when it is unavailable or does
 * not answer, asks whether to go on in a temporary session; true when this
 * page load keeps the database in memory.
 */
export const prepareBootStorage = async (): Promise<boolean> => {
  let prompted = false;
  await prepareEvoluWebStorage({
    requestInMemoryConsent: (issue) => {
      prompted = true;
      pauseBoot();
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
    resumeBoot();
  }
  const memoryOnly = shouldUseInMemoryEvoluStorage();
  if (memoryOnly)
    reportAppLog({
      tag: "boot.temporarySession",
      summary:
        "Running a temporary session: this page load saves nothing on the device",
      payload: {},
    });
  return memoryOnly;
};

/** Starts this page load over in a temporary session, from the boot error screen. */
export const continueInTemporarySession = (): void => {
  enableInMemoryEvoluStorageForSession();
  window.location.reload();
};

/** The HTML shell clears the app's caches and service worker, then reloads. */
export const clearCacheAndReload = (): void => {
  window.dispatchEvent(new Event("linky-clear-cache-and-reload"));
};

// Before the app mounts, Evolu refusing the database fails the boot; the other-tab notice reloads once the other tab lets go.
const watchEvoluBootError = (run: EvoluRun): void => {
  let otherTabShown = false;
  const report = () => {
    if (mounted) return;
    const error = run.deps.evoluError.get();
    if (error !== null) {
      pauseBoot();
      if (OTHER_TAB_ERRORS.has(error.type)) otherTabShown = true;
      failBoot(error, "evolu");
    } else if (otherTabShown) window.location.reload();
  };
  run.deps.evoluError.subscribe(report);
  report();
};

/**
 * Opens the signed-in session's database and waits until it answers. Evolu
 * moves an Evolu 7 database in before it answers, which can take minutes and
 * which a reload would roll back, so the boot shows the move and pauses its
 * watchdogs meanwhile.
 */
export const openBootEvolu = async (
  registry: AtomRegistry.AtomRegistry,
  memoryOnly: boolean,
): Promise<void> => {
  const run = createEvoluRun();
  watchEvoluBootError(run);
  // Without an app mnemonic, Evolu opens and migrates the anonymous database this name gives.
  const mnemonic =
    sessionSecrets(registry.get(sessionAtom))?.appMnemonic ?? null;
  const moving =
    !memoryOnly &&
    (await hasEvolu7Database(generateDbNameFromMnemonic(mnemonic)));
  if (moving) {
    pauseBoot();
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
    resumeBoot();
  }
};

// The Vite app's wipe bounds: an unresponsive tab leader can hold the open, and Evolu's own delete takes up to 30 s after a slow worker start.
const WIPE_LIMIT_MS = { open: 15_000, delete: 90_000 } as const;
const WIPE_TIMEOUTS = {
  open: "Timed out opening local database for wipe",
  delete: "Timed out wiping local database",
} as const;

const otherTabsHoldTheDatabase = () =>
  new Error("Close other Linky tabs to finish wiping local storage", {
    cause: { type: "DatabaseHeldError" },
  });

// A worker script that never loaded; Evolu reports it as an unknown error.
const isWorkerLoadFailure = (error: EvoluError): boolean =>
  error.type === "UnknownError" &&
  isRecord(error.error) &&
  (error.error.message === "The SharedWorker failed to load." ||
    (typeof error.error.filename === "string" &&
      typeof error.error.lineno === "number"));

/**
 * Gives a wipe its Evolu run, failing it when Evolu refuses the database
 * while it opens, when the worker cannot start while it deletes, when a step
 * outlasts its bound, or when the page enters the back-forward cache; the run
 * is disposed however the wipe ends.
 */
const boundedWipe = async <T>(
  wipe: (startRun: () => WipeRun) => Promise<T>,
  pageHidden: AbortSignal,
): Promise<T> => {
  const runs: Array<ReturnType<typeof createEvoluRun>> = [];
  let failNow: (error: Error) => void = () => {};
  const failed = new Promise<never>((_resolve, reject) => {
    failNow = reject;
  });
  failed.catch(() => {});
  const onPageHidden = () =>
    failNow(new Error("Page entered back-forward cache"));
  if (pageHidden.aborted) onPageHidden();
  pageHidden.addEventListener("abort", onPageHidden);
  const startRun = (): WipeRun => {
    let opening = true;
    const wipeRun = createEvoluRun({
      onSharedWorkerUnsupported: () => failNow(otherTabsHoldTheDatabase()),
    });
    runs.push(wipeRun);
    const watch = () => {
      const error = wipeRun.deps.evoluError.get();
      if (
        error !== null &&
        (opening ||
          error.type === "OtherBuildRunningError" ||
          isWorkerLoadFailure(error))
      )
        failNow(new Error("Could not wipe local database", { cause: error }));
    };
    wipeRun.deps.evoluError.subscribe(watch);
    watch();
    return {
      run: wipeRun,
      bound: async (work, step) => {
        opening = step === "open";
        watch();
        let timer = 0;
        try {
          return await Promise.race([
            work,
            failed,
            new Promise<never>((_resolve, reject) => {
              timer = window.setTimeout(
                () => reject(new Error(WIPE_TIMEOUTS[step])),
                WIPE_LIMIT_MS[step],
              );
            }),
          ]);
        } finally {
          window.clearTimeout(timer);
        }
      },
    };
  };
  try {
    return await wipe(startRun);
  } finally {
    pageHidden.removeEventListener("abort", onPageHidden);
    await Promise.all(runs.map((run) => run[Symbol.asyncDispose]()));
  }
};

/**
 * Runs `task` holding the wallet-work lock exclusively, so no tab runs wallet
 * work and none starts meanwhile; rejects with an AbortError when other tabs
 * keep theirs for 30 s or `stop` aborts first.
 */
const lockOutWalletWork = <T>(
  stop: AbortSignal,
  task: () => Promise<T>,
): Promise<T> => {
  // Safari before 17.4 has no AbortSignal.any.
  const waiting = new AbortController();
  const stopWaiting = () => waiting.abort();
  const timer = window.setTimeout(stopWaiting, WIPE_WALLET_LOCK_TIMEOUT_MS);
  stop.addEventListener("abort", stopWaiting);
  return navigator.locks
    .request(
      WALLET_WORK_LOCK_NAME,
      { mode: "exclusive", signal: waiting.signal },
      () => {
        window.clearTimeout(timer);
        return task();
      },
    )
    .finally(() => {
      window.clearTimeout(timer);
      stop.removeEventListener("abort", stopWaiting);
    });
};

/**
 * Runs a pending sign-out's wipe once no tab runs wallet work and none starts
 * meanwhile, so a payment in any tab completes or fails before its identity
 * goes; when other tabs keep wallet work running for 30 s, fails asking to let
 * it finish, and the next start tries again.
 */
export const holdWalletWorkForSignOut = async (
  wipe: () => Promise<void>,
): Promise<void> => {
  pauseBoot();
  let granted = false;
  try {
    if (typeof navigator.locks?.request !== "function") return await wipe();
    return await lockOutWalletWork(new AbortController().signal, () => {
      granted = true;
      return wipe();
    });
  } catch (error) {
    if (!granted && error instanceof DOMException)
      throw new Error(
        "A payment in another Linky tab is still running. Let it finish or close that tab. Then reload to finish logging out.",
      );
    throw error;
  } finally {
    resumeBoot();
  }
};

/**
 * Runs a local data wipe once no tab runs wallet work and none starts
 * meanwhile; when other tabs keep it for 30 s, fails asking to close them.
 */
export const holdWalletWorkForWipe = async <T>(
  wipe: (startRun: () => WipeRun) => Promise<T>,
): Promise<T> => {
  // Installed before the locks, as in the Vite app: a page leaving for the back-forward cache drops its queued lock requests and the wipe, and reloads when shown again.
  const pageHidden = new AbortController();
  const onPageHide = (event: PageTransitionEvent) => {
    if (!event.persisted) return;
    pageHidden.abort();
    window.addEventListener(
      "pageshow",
      (shown) => {
        if (shown.persisted) window.location.reload();
      },
      { once: true },
    );
  };
  window.addEventListener("pagehide", onPageHide);
  pauseBoot();
  let granted = false;
  try {
    if (typeof navigator.locks?.request !== "function")
      return await boundedWipe(wipe, pageHidden.signal);
    return await navigator.locks.request(
      "linky.evoluWipe",
      { signal: pageHidden.signal },
      () =>
        lockOutWalletWork(pageHidden.signal, () => {
          granted = true;
          return boundedWipe(wipe, pageHidden.signal);
        }),
    );
  } catch (error) {
    if (pageHidden.signal.aborted) return new Promise<never>(() => {});
    if (!granted && error instanceof DOMException)
      throw otherTabsHoldTheDatabase();
    throw error;
  } finally {
    window.removeEventListener("pagehide", onPageHide);
    resumeBoot();
  }
};

/** Reloads, once this tab's wallet work settles, when another tab asks to clear the local data. */
export const reloadWhenAnotherTabWipes = (reload: () => void): void => {
  window.addEventListener("storage", (event) => {
    if (event.key === EVOLU_WIPE_PENDING_STORAGE_KEY && event.newValue)
      reload();
  });
};

window.addEventListener("unhandledrejection", (event) => {
  if (
    isClipboardReadPermissionError(event.reason) ||
    isBenignFetchAbortError(event.reason)
  ) {
    event.preventDefault();
    return;
  }
  if (!mounted) failBoot(event.reason, "unhandled-rejection");
});

window.addEventListener("error", (event) => {
  const error: unknown = event.error ?? event.message;
  if (isClipboardReadPermissionError(error) || isBenignFetchAbortError(error)) {
    event.preventDefault();
    return;
  }
  if (!mounted) failBoot(error, "window-error");
});

export const withWalletPaused = <T>(task: () => Promise<T>) => {
  if (typeof navigator.locks?.request !== "function")
    throw new Error("Cannot exclude wallet work in other tabs");
  return lockOutWalletWork(new AbortController().signal, task);
};
