import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { EVOLU_WIPE_PENDING_STORAGE_KEY } from "@linky-fit/linky-core/lib/evoluWipe";
import { sleep } from "@linky-fit/linky-core/utils/time";
import { isRecord } from "@linky-fit/linky-core/utils/unknown";
import { safeLocalStorageGet } from "./browserStorage.web";

export const WALLET_WORK_LOCK_NAME = "linky.walletWork";

export class EvoluWipePendingError extends Error {
  override readonly name = "EvoluWipePendingError";
  constructor() {
    super("Local database wipe is pending");
  }
}

const listeners = new Set<(needRefresh: boolean) => void>();
const walletWork = new Set<Promise<void>>();
let sharedCount = 0;
let releaseShared: (() => void) | null = null;
let needRefresh = false;
let applying = false;
let reloadingWork = false;
let reloadingAlive = false;
let reloadRequested = false;
let updateSW: ((reloadPage?: boolean) => Promise<void>) | null = null;
let holdForEveryTab = false;
const startedAt = Date.now();
let interacted = false;

if (typeof window !== "undefined")
  for (const ev of ["pointerdown", "keydown"])
    window.addEventListener(ev, () => (interacted = true), {
      capture: true,
      once: true,
    });

const reloadPage = () => {
  if (reloadRequested) return;
  reloadRequested = true;
  if (typeof location === "undefined") return;
  void (async () => {
    if (location.pathname !== "/") {
      const res = await fetch(`${location.origin}${location.pathname}`, {
        method: "HEAD",
        cache: "no-store",
        redirect: "manual",
        signal: AbortSignal.timeout(3_000),
      }).catch(() => null);
      if (res?.status === 404) return location.replace("/");
    }
    location.reload();
  })();
};

export const recordPwaRegistered = (
  fn: ((reloadPage?: boolean) => Promise<void>) | null,
) => {
  updateSW = fn;
};
export const markPwaNeedRefresh = (v: boolean) => {
  if ((v && applying) || needRefresh === v) return;
  needRefresh = v;
  for (const l of listeners) l(v);
};
export const recordPwaControllerChange = () => markPwaNeedRefresh(false);
export const subscribePwaNeedRefresh = (fn: (needRefresh: boolean) => void) => {
  listeners.add(fn);
  fn(needRefresh);
  return () => void listeners.delete(fn);
};
export const isApplyingPwaUpdate = () => applying;
export const holdUpdatesForWalletWorkInEveryTab = () => {
  holdForEveryTab = true;
};

const lockExclusive = (ifAvailable: boolean) =>
  new Promise<(() => void) | null>((resolve) =>
    navigator.locks
      .request(
        WALLET_WORK_LOCK_NAME,
        { mode: "exclusive", ifAvailable },
        (l) =>
          l === null
            ? (resolve(null), undefined)
            : new Promise<void>((rel) => resolve(() => rel())),
      )
      .catch(() => resolve(() => {})),
  );

const lockAllTabs = async () => {
  if (typeof navigator === "undefined" || !navigator.locks) return () => {};
  const free = await lockExclusive(true);
  if (free) return free;
  reportAppLog({
    tag: "pwa.updateWaitsForWalletWork",
    summary: "Update waits for wallet work in another tab",
    payload: {},
  });
  return (await lockExclusive(false)) ?? (() => {});
};

const waitWork = async () => {
  while (walletWork.size > 0) await Promise.allSettled(walletWork);
};
const wipePending = () =>
  safeLocalStorageGet(EVOLU_WIPE_PENDING_STORAGE_KEY) !== null;

export const deferPwaUpdateWhile = (work: Promise<void>): void => {
  walletWork.add(work);
  const done = () => void walletWork.delete(work);
  void work.then(done, done);
};

export const acquireWalletWorkGuard = async (): Promise<() => void> => {
  let releaseWork = () => {};
  const work = new Promise<void>((r) => (releaseWork = r));
  const joinShared = () => {
    sharedCount += 1;
    deferPwaUpdateWhile(work);
    const owner = releaseShared;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      releaseWork();
      if (
        owner &&
        releaseShared === owner &&
        sharedCount > 0 &&
        --sharedCount === 0
      )
        releaseShared();
    };
  };
  if (sharedCount > 0) return joinShared();
  if (wipePending()) throw new EvoluWipePendingError();
  if (typeof navigator === "undefined" || !navigator.locks) {
    deferPwaUpdateWhile(work);
    return releaseWork;
  }

  return new Promise<() => void>((resolve, reject) => {
    const abort = new AbortController();
    let granted = false;
    let owned: (() => void) | null = null;
    const onHide = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      abort.abort();
      releaseWork();
      owned?.();
    };
    const off = () =>
      typeof window !== "undefined" &&
      window.removeEventListener("pagehide", onHide);
    const fail = (err: Error) => {
      off();
      releaseWork();
      reject(err);
    };
    if (typeof window !== "undefined")
      window.addEventListener("pagehide", onHide);

    void navigator.locks
      .request(
        WALLET_WORK_LOCK_NAME,
        { mode: "shared", signal: abort.signal },
        () => {
          granted = true;
          if (abort.signal.aborted)
            return fail(new Error("Page entered back-forward cache"));
          if (sharedCount > 0) {
            off();
            return resolve(joinShared());
          }
          if (wipePending()) return fail(new EvoluWipePendingError());
          let settle = () => {};
          const held = new Promise<void>((r) => (settle = r));
          let closed = false;
          const releaseThis = () => {
            if (closed) return;
            closed = true;
            off();
            if (releaseShared === releaseThis) {
              sharedCount = 0;
              releaseShared = null;
            }
            settle();
          };
          owned = releaseThis;
          releaseShared = releaseThis;
          resolve(joinShared());
          return held;
        },
      )
      .catch(() => {
        if (granted) {
          off();
          releaseWork();
          return owned?.();
        }
        if (abort.signal.aborted)
          return fail(new Error("Page entered back-forward cache"));
        if (wipePending()) return fail(new EvoluWipePendingError());
        off();
        deferPwaUpdateWhile(work);
        resolve(releaseWork);
      });
  });
};

export const acquireWalletWorkGuardUnlessReloading = async (): Promise<
  () => void
> => {
  if (reloadRequested) throw new Error("The page is reloading");
  const release = await acquireWalletWorkGuard();
  if (!reloadRequested) return release;
  release();
  throw new Error("The page is reloading");
};

export const reloadAfterWalletWork = (): void => {
  if (reloadingWork) return;
  reloadingWork = true;
  void waitWork().then(reloadPage);
};

export const reloadAfterWalletWorkWhileWorkerAlive = (
  isWorkerAlive: (timeoutMs: number) => Promise<boolean>,
): void => {
  if (reloadingAlive) return;
  reloadingAlive = true;
  void (async () => {
    try {
      while (walletWork.size > 0) {
        const alive = await Promise.race([
          waitWork().then(() => false),
          isWorkerAlive(10_000).catch(() => false),
        ]);
        if (!alive) break;
        if (
          await Promise.race([
            waitWork().then(() => true),
            sleep(5_000).then(() => false),
          ])
        )
          break;
      }
    } finally {
      reloadPage();
    }
  })();
};

const countSwClients = (): Promise<number | null> => {
  const ctrl =
    typeof navigator !== "undefined"
      ? navigator.serviceWorker?.controller
      : null;
  if (!ctrl) return Promise.resolve(null);
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    const t = setTimeout(() => resolve(null), 1_000);
    ch.port1.onmessage = (e: MessageEvent<unknown>) => {
      clearTimeout(t);
      resolve(
        isRecord(e.data) && typeof e.data.count === "number"
          ? e.data.count
          : null,
      );
    };
    ctrl.postMessage({ type: "CLIENT_COUNT" }, [ch.port2]);
  });
};

export const handlePwaUpdateAvailable = async ({
  applyAtOnce,
}: {
  readonly applyAtOnce: boolean;
}) => {
  if (
    applyAtOnce ||
    (Date.now() - startedAt < 5_000 &&
      !interacted &&
      (await countSwClients()) === 1 &&
      !interacted)
  )
    return applyPwaUpdate();
  markPwaNeedRefresh(true);
};

export const applyPwaUpdate = async () => {
  if (applying) return;
  applying = true;
  markPwaNeedRefresh(false);
  await waitWork();
  const releaseAll = holdForEveryTab ? await lockAllTabs() : () => {};
  if (!updateSW) return reloadAfterWalletWork();
  try {
    await updateSW(true);
    if (typeof window !== "undefined")
      window.setTimeout(() => applying && reloadAfterWalletWork(), 1_500);
  } catch (e) {
    releaseAll();
    applying = false;
    markPwaNeedRefresh(true);
    console.warn("[linky][pwa] updateSW failed", e);
    reloadAfterWalletWork();
  }
};
