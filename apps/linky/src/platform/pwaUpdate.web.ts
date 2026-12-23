import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { EVOLU_WIPE_PENDING_STORAGE_KEY } from "@linky-fit/linky-core/lib/evoluWipe";
import { safeLocalStorageGet } from "./browserStorage.web";
import { sleep } from "@linky-fit/linky-core/utils/time";

type Listener = (needRefresh: boolean) => void;

const STARTUP_AUTO_UPDATE_WINDOW_MS = 5_000;
const CLIENT_COUNT_TIMEOUT_MS = 1_000;
const TAKEOVER_TIMEOUT_MS = 1_500;
const WORKER_PROBE_INTERVAL_MS = 5_000;
const WORKER_PROBE_TIMEOUT_MS = 10_000;

/** Shared Web Lock held by any tab with in-flight wallet operations; boot wipes take it exclusively. */
export const WALLET_WORK_LOCK_NAME = "linky.walletWork";

export class EvoluWipePendingError extends Error {
  override readonly name = "EvoluWipePendingError";

  constructor() {
    super("Local database wipe is pending");
  }
}

const listeners = new Set<Listener>();
const walletWork = new Set<Promise<void>>();
let sharedLockCount = 0;
let releaseSharedLock: (() => void) | null = null;
let needRefresh = false;
let applyingUpdate = false;
let reloadingAfterWalletWork = false;
let reloadingWhileWorkerAlive = false;
let reloadRequested = false;
let updateSW: ((reloadPage?: boolean) => Promise<void>) | null = null;
let holdForEveryTab = false;

const appStartTime = Date.now();
let userHasInteracted = false;

if (typeof window !== "undefined") {
  for (const eventName of ["pointerdown", "keydown"]) {
    window.addEventListener(
      eventName,
      () => {
        userHasInteracted = true;
      },
      { capture: true, once: true },
    );
  }
}

const SERVED_PROBE_TIMEOUT_MS = 3_000;

/**
 * Reloads at the current path, or at `/` when the server answers it with 404:
 * a deployment rolled back to the Vite build serves no Expo path, and its
 * worker takes over only after this reload. A redirect, any other answer, no
 * answer within 3 s or none at all reloads in place.
 */
const reloadWhereServed = async (): Promise<void> => {
  if (location.pathname !== "/") {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), SERVED_PROBE_TIMEOUT_MS);
    const response = await fetch(`${location.origin}${location.pathname}`, {
      method: "HEAD",
      cache: "no-store",
      redirect: "manual",
      signal: abort.signal,
    }).catch(() => null);
    clearTimeout(timer);
    if (response?.status === 404) {
      location.replace("/");
      return;
    }
  }
  location.reload();
};

const reloadPage = () => {
  if (reloadRequested) return;
  reloadRequested = true;
  if (typeof location !== "undefined") void reloadWhereServed();
};

const waitingWorker = async (): Promise<ServiceWorker | null> => {
  if (!("serviceWorker" in navigator)) return null;
  const registration = await navigator.serviceWorker
    .getRegistration()
    .catch(() => undefined);
  return registration?.waiting ?? null;
};

/**
 * Finishes an accepted update no worker takeover reloaded within 1.5 s. The
 * new worker takes over only once the old one has no request in flight, such
 * as an image from a slow host. A reload before that lands on the old build
 * again or loses its files midway, so the page stays usable until the takeover.
 */
const finishUnreloadedUpdate = async (
  accepted: ServiceWorker | null,
  releaseWalletWork: () => void,
): Promise<void> => {
  await sleep(TAKEOVER_TIMEOUT_MS);
  const waiting = await waitingWorker();
  if (waiting === null) {
    reloadAfterWalletWork();
    return;
  }
  reportAppLog({
    tag: "pwa.updateWaitsForWorker",
    summary: "The update waits until the previous service worker is idle",
    payload: {},
  });
  navigator.serviceWorker.addEventListener(
    "controllerchange",
    reloadAfterWalletWork,
    { once: true },
  );
  applyingUpdate = false;
  releaseWalletWork();
  // A newer update replaced the accepted one and was not offered meanwhile.
  if (waiting !== accepted) markPwaNeedRefresh(true);
};

export const recordPwaRegistered = (
  fn: ((reloadPage?: boolean) => Promise<void>) | null,
) => {
  updateSW = fn;
};

export const markPwaNeedRefresh = (value: boolean) => {
  if (value && applyingUpdate) return;
  if (needRefresh === value) return;
  needRefresh = value;
  for (const listener of listeners) {
    listener(value);
  }
};

export const recordPwaControllerChange = () => {
  markPwaNeedRefresh(false);
};

export const subscribePwaNeedRefresh = (listener: Listener) => {
  listeners.add(listener);
  listener(needRefresh);
  return () => {
    listeners.delete(listener);
  };
};

export const isApplyingPwaUpdate = () => applyingUpdate;

/** Makes an update wait for wallet work in every tab of the origin, not only in this one. */
export const holdUpdatesForWalletWorkInEveryTab = (): void => {
  holdForEveryTab = true;
};

/** The exclusive wallet-work lock, held until the returned release runs; null when `ifAvailable` found it taken. */
const lockWalletWork = (ifAvailable: boolean): Promise<(() => void) | null> =>
  new Promise((resolve) => {
    navigator.locks
      .request(
        WALLET_WORK_LOCK_NAME,
        { mode: "exclusive", ifAvailable },
        (lock) => {
          if (lock === null) {
            resolve(null);
            return undefined;
          }
          return new Promise<void>((release) => resolve(() => release()));
        },
      )
      // A document that is not fully active gets no lock and runs no work to wait for.
      .catch(() => resolve(() => {}));
  });

// Held until the page unloads into the update; every tab's wallet work holds the shared lock.
const lockOutWalletWorkInEveryTab = async (): Promise<() => void> => {
  if (typeof navigator === "undefined" || !navigator.locks) return () => {};
  const free = await lockWalletWork(true);
  if (free !== null) return free;
  reportAppLog({
    tag: "pwa.updateWaitsForWalletWork",
    summary: "The update waits until wallet work in another tab finishes",
    payload: {},
  });
  return (await lockWalletWork(false)) ?? (() => {});
};

const waitForWalletWork = async (): Promise<void> => {
  while (walletWork.size > 0) await Promise.allSettled(walletWork);
};

const isEvoluWipePending = (): boolean =>
  safeLocalStorageGet(EVOLU_WIPE_PENDING_STORAGE_KEY) !== null;

/** Holds the update's reload back until `work` settles, so it cannot cut a wallet operation short. */
export const deferPwaUpdateWhile = (work: Promise<void>): void => {
  walletWork.add(work);
  const release = () => {
    walletWork.delete(work);
  };
  void work.then(release, release);
};

/**
 * Acquires the shared `"linky.walletWork"` Web Lock and holds back reloads
 * before a wallet operation begins. Re-entrant within a tab while the shared
 * lock is already held so nested operations never queue behind a sibling's
 * exclusive wipe request. Rejects with `EvoluWipePendingError` if a local
 * database wipe is pending, and aborts/releases on persisted `pagehide` so a
 * bfcache-frozen tab cannot pin a boot wipe.
 */
export const acquireWalletWorkGuard = async (): Promise<() => void> => {
  let releaseWork = () => {};
  const work = new Promise<void>((resolve) => {
    releaseWork = resolve;
  });

  const makeReleasingHandle = (
    ownerLock: (() => void) | null,
  ): (() => void) => {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      releaseWork();
      if (
        ownerLock !== null &&
        releaseSharedLock === ownerLock &&
        sharedLockCount > 0
      ) {
        sharedLockCount -= 1;
        if (sharedLockCount === 0) {
          releaseSharedLock();
        }
      }
    };
  };

  // Already holding this tab's shared lock: admit nested calls even if a wipe
  // started meanwhile so the in-flight operation can finish before reloading.
  if (sharedLockCount > 0) {
    sharedLockCount += 1;
    deferPwaUpdateWhile(work);
    return makeReleasingHandle(releaseSharedLock);
  }

  if (isEvoluWipePending()) throw new EvoluWipePendingError();

  const hasLocks =
    typeof navigator !== "undefined" &&
    "locks" in navigator &&
    Boolean(navigator.locks);

  if (!hasLocks) {
    deferPwaUpdateWhile(work);
    return releaseWork;
  }

  return new Promise<() => void>((resolveAcquire, rejectAcquire) => {
    const abortController = new AbortController();
    let granted = false;
    let bfcacheAborted = false;
    let releaseOwnedLock: (() => void) | null = null;

    const onPageHide = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      bfcacheAborted = true;
      abortController.abort();
      releaseWork();
      releaseOwnedLock?.();
    };
    const removePageHide = () => {
      if (typeof window !== "undefined") {
        window.removeEventListener("pagehide", onPageHide);
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", onPageHide);
    }

    void navigator.locks
      .request(
        WALLET_WORK_LOCK_NAME,
        { mode: "shared", signal: abortController.signal },
        () => {
          granted = true;
          if (bfcacheAborted || abortController.signal.aborted) {
            removePageHide();
            releaseWork();
            rejectAcquire(new Error("Page entered back-forward cache"));
            return;
          }
          if (sharedLockCount > 0) {
            removePageHide();
            sharedLockCount += 1;
            deferPwaUpdateWhile(work);
            resolveAcquire(makeReleasingHandle(releaseSharedLock));
            return;
          }
          if (isEvoluWipePending()) {
            removePageHide();
            releaseWork();
            rejectAcquire(new EvoluWipePendingError());
            return;
          }
          let settleLock = () => {};
          const lockHeld = new Promise<void>((resolve) => {
            settleLock = resolve;
          });
          let lockSettled = false;
          const releaseThisLock = () => {
            if (lockSettled) return;
            lockSettled = true;
            removePageHide();
            if (releaseSharedLock === releaseThisLock) {
              sharedLockCount = 0;
              releaseSharedLock = null;
            }
            settleLock();
          };
          releaseOwnedLock = releaseThisLock;
          sharedLockCount = 1;
          releaseSharedLock = releaseThisLock;
          deferPwaUpdateWhile(work);
          resolveAcquire(makeReleasingHandle(releaseThisLock));
          return lockHeld;
        },
      )
      .catch(() => {
        removePageHide();
        if (granted) {
          releaseWork();
          releaseOwnedLock?.();
          return;
        }
        if (bfcacheAborted || abortController.signal.aborted) {
          releaseWork();
          rejectAcquire(new Error("Page entered back-forward cache"));
          return;
        }
        if (isEvoluWipePending()) {
          releaseWork();
          rejectAcquire(new EvoluWipePendingError());
          return;
        }
        deferPwaUpdateWhile(work);
        resolveAcquire(releaseWork);
      });
  });
};

/**
 * The Expo app's wallet guard: `acquireWalletWorkGuard`, refused once this
 * page asked to reload, also when it asked while the work waited for the
 * lock, so the reload never cuts off work it no longer waits for.
 */
export const acquireWalletWorkGuardUnlessReloading = async (): Promise<
  () => void
> => {
  if (reloadRequested) throw new Error("The page is reloading");
  const release = await acquireWalletWorkGuard();
  if (!reloadRequested) return release;
  release();
  throw new Error("The page is reloading");
};

/** Waits for all in-flight wallet operations to settle before reloading the page. */
export const reloadAfterWalletWork = (): void => {
  if (reloadingAfterWalletWork) return;
  reloadingAfterWalletWork = true;
  void waitForWalletWork().then(reloadPage);
};

/**
 * Reloads once all in-flight wallet operations finish, polling `isWorkerAlive`
 * while wallet work stays pending. A live database worker (e.g. a waiting newer
 * build, even repeated) keeps the wait open until every payment settles; a dead,
 * throwing, or bfcache-disposed worker breaks out and reloads once the probe fails.
 */
export const reloadAfterWalletWorkWhileWorkerAlive = (
  isWorkerAlive: (timeoutMs: number) => Promise<boolean>,
): void => {
  if (reloadingWhileWorkerAlive) return;
  reloadingWhileWorkerAlive = true;
  const checkAlive = async (): Promise<boolean> => {
    try {
      return await isWorkerAlive(WORKER_PROBE_TIMEOUT_MS);
    } catch {
      return false;
    }
  };
  void (async () => {
    try {
      while (walletWork.size > 0) {
        const outcome = await Promise.race([
          waitForWalletWork().then(() => "drained" as const),
          checkAlive().then((alive) =>
            alive ? ("alive" as const) : ("dead" as const),
          ),
        ]);
        if (outcome !== "alive") break;
        const drained = await Promise.race([
          waitForWalletWork().then(() => true),
          sleep(WORKER_PROBE_INTERVAL_MS).then(() => false),
        ]);
        if (drained) break;
      }
    } finally {
      reloadPage();
    }
  })();
};

const readClientCount = (data: unknown): number | null => {
  if (typeof data === "object" && data !== null && "count" in data) {
    const { count } = data;
    if (typeof count === "number") return count;
  }
  return null;
};

// Asks the controlling service worker how many window clients are open.
// Resolves null when there is no controller or the SW predates the
// CLIENT_COUNT handler (the reply then never arrives and the timeout fires).
const countSwClients = (): Promise<number | null> => {
  const controller =
    typeof navigator !== "undefined" && "serviceWorker" in navigator
      ? navigator.serviceWorker.controller
      : null;
  if (!controller) return Promise.resolve(null);
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(null), CLIENT_COUNT_TIMEOUT_MS);
    channel.port1.onmessage = (event: MessageEvent<unknown>) => {
      clearTimeout(timer);
      resolve(readClientCount(event.data));
    };
    controller.postMessage({ type: "CLIENT_COUNT" }, [channel.port2]);
  });
};

// Production: a fresh, untouched, single-tab load applies a pending
// service worker update silently (one reload before the user does anything);
// every other case falls back to the update banner. Auto-applying is skipped
// whenever other tabs are open because SKIP_WAITING reloads all of them.
export const handlePwaUpdateAvailable = async ({
  applyAtOnce,
}: {
  /** A development build applies every update at once. */
  readonly applyAtOnce: boolean;
}) => {
  if (applyAtOnce) {
    await applyPwaUpdate();
    return;
  }
  const withinStartupWindow =
    Date.now() - appStartTime < STARTUP_AUTO_UPDATE_WINDOW_MS;
  if (!withinStartupWindow || userHasInteracted) {
    markPwaNeedRefresh(true);
    return;
  }
  const clientCount = await countSwClients();
  if (clientCount === 1 && !userHasInteracted) {
    console.log("[linky][pwa] auto-applying update on fresh load");
    await applyPwaUpdate();
    return;
  }
  markPwaNeedRefresh(true);
};

export const applyPwaUpdate = async () => {
  if (applyingUpdate) return;
  applyingUpdate = true;
  markPwaNeedRefresh(false);
  await waitForWalletWork();
  const releaseWalletWork = holdForEveryTab
    ? await lockOutWalletWorkInEveryTab()
    : () => {};
  if (!updateSW) {
    reloadAfterWalletWork();
    return;
  }
  try {
    // Read before the update is accepted: a worker replaced meanwhile is then offered again, never forgotten.
    const accepted = await waitingWorker();
    await updateSW(true);
    void finishUnreloadedUpdate(accepted, releaseWalletWork);
  } catch (error) {
    releaseWalletWork();
    applyingUpdate = false;
    markPwaNeedRefresh(true);
    console.warn("[linky][pwa] updateSW failed", error);
    reloadAfterWalletWork();
  }
};
