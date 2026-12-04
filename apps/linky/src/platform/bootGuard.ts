import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { EVOLU_WIPE_PENDING_STORAGE_KEY } from "@linky-fit/linky-core/lib/evoluWipe";
import { openSessionEvolu } from "@linky-fit/linky-core/state/session/evolu";
import {
  sessionAtom,
  sessionSecrets,
} from "@linky-fit/linky-core/state/session/session";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import {
  awaitDatabaseReady,
  type EvoluRun,
  generateDbNameFromMnemonic,
} from "@linky-fit/linksync/evolu";
import type { AtomRegistry } from "effect/reactivity";
import { setBootStatus } from "../bootStatus";
import {
  isBenignFetchAbortError,
  isClipboardReadPermissionError,
} from "./benignErrors.web";
import { makeBootDiagnostics } from "./bootDiagnostics.web";
import {
  createEvoluRun,
  registerEvoluWorkerProbe,
} from "./browserEvoluRun.web";
import { appConfig } from "./config";
import { evoluBootError, OTHER_TAB_ERRORS } from "./evoluBootError.web";
import {
  enableInMemoryEvoluStorageForSession,
  hasEvolu7Database,
  prepareEvoluWebStorage,
  shouldUseInMemoryEvoluStorage,
} from "./evoluWebStorage.web";
import { WALLET_WORK_LOCK_NAME } from "./pwaUpdate.web";

/*
 * The web boot's guards, the Vite app's: boot stages and errors go to the
 * redacted diagnostics, a boot stuck for 15 s shows its error, and the HTML
 * shell's watchdog (scripts/buildBootShell.ts) hears when the app mounts,
 * fails or waits on the user.
 */

const STUCK_BOOT_MS = 15_000;
const WIPE_WALLET_LOCK_TIMEOUT_MS = 30_000;

const diagnostics = makeBootDiagnostics({
  commit: "",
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

const armStuckTimer = (): void => {
  window.clearTimeout(stuckTimer);
  stuckTimer = window.setTimeout(() => {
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
  window.dispatchEvent(new Event("linky-boot-failed"));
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
  recordBootStage("init");
  armStuckTimer();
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
  const mnemonic = sessionSecrets(registry.get(sessionAtom))?.appMnemonic;
  const moving =
    !memoryOnly &&
    typeof mnemonic === "string" &&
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
  const { evolu } = await openSessionEvolu(registry, run, { memoryOnly });
  registerEvoluWorkerProbe(run, evolu);
  await awaitDatabaseReady(evolu, run.deps.evoluError);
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

/**
 * Runs a local data wipe once no tab runs wallet work and none starts
 * meanwhile; when other tabs keep it for 30 s, fails asking to close them.
 */
export const holdWalletWorkForWipe = async <T>(
  wipe: () => Promise<T>,
): Promise<T> => {
  if (typeof navigator.locks?.request !== "function") return wipe();
  pauseBoot();
  let granted = false;
  try {
    return await navigator.locks.request("linky.evoluWipe", () =>
      navigator.locks.request(
        WALLET_WORK_LOCK_NAME,
        {
          mode: "exclusive",
          signal: AbortSignal.timeout(WIPE_WALLET_LOCK_TIMEOUT_MS),
        },
        () => {
          granted = true;
          return wipe();
        },
      ),
    );
  } catch (error) {
    if (!granted && error instanceof DOMException)
      throw new Error("Close other Linky tabs to finish wiping local storage", {
        cause: { type: "DatabaseHeldError" },
      });
    throw error;
  } finally {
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
